// 必须放在所有 remons-* 包之前：提前挂载本地 KaTeX，避免组件库从 CDN 注入脚本被 CSP 拦截
import './katex-setup';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MarkdownEditor } from 'remons-markdown-editor';
import type {
  EditorMode,
  MarkdownEditorRef,
  PreviewOptions,
  ThemeMode as LibraryThemeMode,
} from 'remons-markdown-editor';
import 'remons-markdown-editor/style.css';
// 插件语法（tabs / 日历 / alerts 等）的样式独立打包，编辑器样式未内联。
// remons-markdown-editor 2.0.0 起不再把 plugins 作为运行时依赖，扩展需要自己声明。
import 'remons-markdown-plugins/style.css';
import hljs from 'highlight.js';
import { initHighlighter, languagesCommon } from 'remons-render-markdown';
// TOC 目录按钮/侧边栏、回到顶部等样式在 render-markdown 自己的 style.css 里，
// remons-markdown-editor/style.css 并未包含（构建时未内联），不导入的话
// showToc 打开的面板会以无样式裸 DOM 呈现（近似不可见）
import 'remons-render-markdown/style.css';
import type {
  EditorConfig,
  ExtensionToWebviewMessage,
  ThemeMode,
  ViewMode,
  WebviewToExtensionMessage,
} from '../messages';
import './preview-mode.css';

// acquireVsCodeApi 在单个 webview 生命周期内只能调用一次，模块顶层持有单例
const vscode = acquireVsCodeApi<{
  mode?: ViewMode;
  theme?: ThemeMode;
  immersive?: boolean;
}>();

// 面板重建时恢复上次会话的选择（没切换过则以配置为准，见 load 消息）
const savedState = vscode.getState() ?? {};

// 注册代码块高亮语言：组件库内部只注册 languagesCommon（仅 7 种），
// 代码块写 python / go / sql 等语言会退化成纯文本。
// 这里从 highlight.js 完整包取出全部已注册语言（含别名，如 py / sh / c++），一并注入。
const allHighlightLanguages: Record<string, unknown> = {};
for (const name of hljs.listLanguages()) {
  const language = hljs.getLanguage(name);
  if (language) {
    allHighlightLanguages[name] = language;
  }
}
initHighlighter({ ...allHighlightLanguages, ...languagesCommon });

/**
 * 主题解析：
 * 组件库通过 <html data-theme="dark|light"> 切换 CSS 变量，这里只负责把扩展的
 * 三态（dark / light / auto）解析成实际生效的深或浅。
 * - auto：跟随 VSCode 当前主题。webview 的 prefers-color-scheme 跟的是操作系统而非
 *   编辑器主题，所以按 body 上的 vscode-* 类名判断，不能交给组件库的 'system'。
 */
function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'auto') {
    const cl = document.body.classList;
    return cl.contains('vscode-light') ||
      cl.contains('vscode-high-contrast-light')
      ? 'light'
      : 'dark';
  }
  return mode;
}

/**
 * 首屏预置主题：组件库的 ThemeProvider 要等 React 挂载后才写 data-theme，
 * 这里先落一次，避免面板打开瞬间闪一下浅色。
 * data-theme 同时驱动 render-markdown 的 color-scheme，滚动条等原生控件也会跟着变。
 */
function applyTheme(mode: ThemeMode): 'dark' | 'light' {
  const theme = resolveTheme(mode);
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  try {
    localStorage.setItem('app-theme-mode', theme);
  } catch {
    // localStorage 不可用时忽略，CSS 变量仍由 data-theme 驱动
  }
  return theme;
}

applyTheme(savedState.theme ?? 'dark');

// 写回文档前的输入防抖，避免每次按键都触发整篇 WorkspaceEdit
const EDIT_DEBOUNCE_MS = 150;

function App() {
  const [text, setText] = useState<string>('');
  const [config, setConfig] = useState<EditorConfig>({
    showPreview: true,
    fullscreen: false,
    defaultMode: 'preview',
    theme: 'dark',
    immersive: false,
  });
  // 视图模式：webview 重建时优先恢复上次模式，否则等 load 时按配置初始化
  const [mode, setMode] = useState<ViewMode>(
    () => vscode.getState()?.mode ?? 'preview'
  );
  // 主题与沉浸式编辑：同样优先恢复当前会话的选择
  const [themeMode, setThemeMode] = useState<ThemeMode>(
    () => savedState.theme ?? 'dark'
  );
  // 实际生效的深/浅色：透传给组件库的 themeMode（受控），也是按钮图标依据
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() =>
    resolveTheme(savedState.theme ?? 'dark')
  );
  const [immersive, setImmersive] = useState<boolean>(
    () => savedState.immersive ?? false
  );

  // 编辑态「回到顶部」需要监听组件库内部的预览面板（.preview），
  // 该节点由 MarkdownEditor 在首帧之后创建，且 BackTop 只在挂载时绑定容器：
  // 因此先以 showBackTop=false 渲染，等 querySelector 命中后再打开开关。
  // undefined = 面板未就绪，null = 当前没有预览面板（沉浸式）
  const [editBackTop, setEditBackTop] = useState<HTMLElement | null>();
  useEffect(() => {
    if (mode !== 'edit') return;
    setEditBackTop(undefined);
    const timer = window.setTimeout(() => {
      setEditBackTop(
        document.querySelector<HTMLElement>('.markdown-editor-app .preview') ??
          null
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mode, immersive, config.showPreview]);

  const editorRef = useRef<MarkdownEditorRef>(null);
  // 权威内容快照：记录当前已知的文档文本，用于识别「外部推送后编辑器回吐的 echo 变更」
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestText = useRef<string>('');
  // CodeMirror 会把 CRLF 归一化为 LF，若原样同步原始文本，编辑器回吐的 LF 会被当成
  // 用户编辑写回文档（把 CRLF 文件改成 LF 并置脏）。这里统一用 LF，写回时再还原。
  const eolRef = useRef<string>('\n');

  const normalizeEol = (value: string) => value.replace(/\r\n?/g, '\n');

  /** 合并写入 webview 状态，避免 theme / immersive 被单字段 setState 丢失 */
  const saveState = (patch: {
    mode?: ViewMode;
    theme?: ThemeMode;
    immersive?: boolean;
  }) => {
    vscode.setState({ ...vscode.getState(), ...patch });
  };

  const postModeChanged = (next: ViewMode) => {
    const message: WebviewToExtensionMessage = {
      command: 'modeChanged',
      mode: next,
    };
    vscode.postMessage(message);
  };

  /** 视图模式：webview 内悬浮按钮与标题栏命令共用同一入口语义 */
  const onModeChanged = (next: ViewMode) => {
    setMode(next);
    saveState({ mode: next });
    postModeChanged(next);
  };

  /** 沉浸式 = 隐藏预览面板；组件库的按钮语义是 showPreview，这里做一次取反 */
  const onShowPreviewChange = (visible: boolean) => {
    const next = !visible;
    setImmersive(next);
    saveState({ immersive: next });
    const message: WebviewToExtensionMessage = {
      command: 'immersiveChanged',
      immersive: next,
    };
    vscode.postMessage(message);
  };

  /**
   * 主题：组件库只会上报 light / dark（用户点按钮即切成显式主题），
   * 一旦在这里切换，就不再是 auto，与标题栏命令的行为保持一致。
   */
  const onLibraryThemeChange = (next: LibraryThemeMode) => {
    const nextMode: ThemeMode =
      next === 'light' ? 'light' : next === 'dark' ? 'dark' : 'auto';
    if (nextMode === themeMode && resolveTheme(nextMode) === resolvedTheme) {
      return;
    }
    setThemeMode(nextMode);
    setResolvedTheme(applyTheme(nextMode));
    saveState({ theme: nextMode });
    const message: WebviewToExtensionMessage = {
      command: 'themeChanged',
      theme: nextMode,
    };
    vscode.postMessage(message);
  };

  const postEdit = (value: string) => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
    }
    debounceTimer.current = setTimeout(() => {
      const message: WebviewToExtensionMessage = {
        command: 'edit',
        text: eolRef.current === '\n' ? value : value.replace(/\n/g, eolRef.current),
      };
      vscode.postMessage(message);
    }, EDIT_DEBOUNCE_MS);
  };

  useEffect(() => {
    const handler = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.command === 'load' || msg.command === 'update') {
        eolRef.current = msg.text.includes('\r\n') ? '\r\n' : '\n';
        const normalized = normalizeEol(msg.text);
        latestText.current = normalized;
        setText(normalized);
        if (msg.command === 'load') {
          setConfig(msg.config);
          // 当前会话未发生过切换时，采用配置的默认值
          const nextMode = vscode.getState()?.mode ?? msg.config.defaultMode;
          setMode(nextMode);
          const nextTheme = vscode.getState()?.theme ?? msg.config.theme;
          setThemeMode(nextTheme);
          setResolvedTheme(applyTheme(nextTheme));
          const nextImmersive =
            vscode.getState()?.immersive ?? msg.config.immersive;
          setImmersive(nextImmersive);
          saveState({
            mode: nextMode,
            theme: nextTheme,
            immersive: nextImmersive,
          });
          // 同步给扩展宿主，用于标题栏按钮显隐
          postModeChanged(nextMode);
        }
      } else if (msg.command === 'setMode') {
        // 标题栏命令发起的切换
        setMode(msg.mode);
        saveState({ mode: msg.mode });
        // 回传宿主：刷新 menus.when 的上下文键，标题栏按钮才能随之切换
        postModeChanged(msg.mode);
      } else if (msg.command === 'setTheme') {
        setThemeMode(msg.theme);
        setResolvedTheme(applyTheme(msg.theme));
        saveState({ theme: msg.theme });
      } else if (msg.command === 'setImmersive') {
        setImmersive(msg.immersive);
        saveState({ immersive: msg.immersive });
      }
    };

    window.addEventListener('message', handler);
    // 通知扩展：webview 已就绪，请求初始内容
    vscode.postMessage({ command: 'ready' } satisfies WebviewToExtensionMessage);

    return () => {
      window.removeEventListener('message', handler);
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, []);

  // auto 模式跟随 VSCode 主题变化（切换主题时会更新 body 上的 vscode-* 类名）
  useEffect(() => {
    if (themeMode !== 'auto') {
      return;
    }
    const observer = new MutationObserver(() => {
      setResolvedTheme(applyTheme('auto'));
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, [themeMode]);

  const handleChange = (value: string) => {
    // 与权威快照相同 => 属于外部推送后编辑器回吐的 echo（或无实际变化），无需回写文档
    if (value === latestText.current) {
      return;
    }
    latestText.current = value;
    setText(value);
    postEdit(value);
  };

  /**
   * 预览参数：
   * - 编辑态：回到顶部要监听组件库内部的 .preview 面板，面板未就绪前先关掉开关；
   * - 预览态：滚动容器由组件库自己持有（.md-preview-only），这里不传 backTopTarget，
   *   否则会覆盖组件库默认的 () => previewScrollRef.current。
   */
  const previewOptions = useMemo<PreviewOptions>(() => {
    const base: PreviewOptions = {
      enableMermaid: true,
      defaultCollapsed: false,
      showToc: true,
      incremental: true,
    };
    if (mode !== 'edit') {
      return { ...base, showBackTop: true };
    }
    return {
      ...base,
      showBackTop: editBackTop !== undefined,
      backTopTarget: editBackTop ?? undefined,
    };
  }, [mode, editBackTop]);

  return (
    <div className='md-host'>
      <MarkdownEditor
        ref={editorRef}
        value={text}
        onChange={handleChange}
        // 只读预览 / 可视化编辑：由组件库决定是否挂载 CodeMirror 与工具栏
        mode={mode}
        onModeChange={(next: EditorMode) => onModeChanged(next)}
        // 沉浸式编辑 = 隐藏预览面板；配置里关掉分栏时不再显示该按钮
        showPreview={config.showPreview && !immersive}
        onShowPreviewChange={onShowPreviewChange}
        floatingActions={{
          theme: true,
          immersive: config.showPreview,
          mode: true,
        }}
        // 传解析后的 light / dark：组件库的 'system' 跟的是操作系统，不是 VSCode 主题
        themeMode={resolvedTheme}
        onThemeModeChange={onLibraryThemeChange}
        fullscreen={config.fullscreen}
        previewOptions={previewOptions}
      />
    </div>
  );
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(<App />);
}
