# Remons Markdown Editor（VSCode 插件）

基于 React 组件 **`remons-markdown-editor`** 的 VSCode Markdown 可视化 **自定义编辑器（Custom Editor）**。
在「可视化编辑 + 实时预览」中编写 Markdown，内容自动同步回底层 `.md` 文件，并复用 VSCode 原生的
保存 / 撤销重做 / 脏标记 / 热退出能力——插件本身不接管文件读写。

- 插件 ID：`remons.markdown-editor`
- 自定义编辑器 `viewType`：`remons.markdownEditor`（对 `*.md` / `*.markdown` 默认接管，`priority: default`）
- 运行环境：VSCode `^1.85.0`

## 目录结构

```
markdown-editor-extension/
├── src/
│   ├── extension.ts        # 扩展宿主：注册 CustomEditorProvider、命令、消息桥、配置读取
│   ├── messages.ts         # 扩展 ↔ Webview 的双向消息协议（类型契约）
│   └── webview/
│       ├── main.tsx        # Webview 内 React 应用入口：消息通信、主题/模式状态、内容同步
│       └── preview-mode.css # Webview 侧 VSCode 特例样式（宿主布局、任务列表复选框、Mermaid 段落）
├── media/                  # 插件图标与 webview 基础样式重置（webview-reset.css）
├── docs/技术文档.md         # 详细设计、依赖调研与实现说明
├── esbuild.js              # 双入口构建（扩展宿主 CJS + Webview IIFE）
├── dev.js                  # 开发监听辅助脚本
└── package.json            # contributes：customEditors / commands / menus / configuration
```

## 使用

1. 打开任意 `.md` / `.markdown` 文件，**默认进入只读预览**（深色主题）；
2. 点击预览左下角铅笔图标（或标题栏铅笔图标），切换到 **可视化编辑器**（CodeMirror 编辑 + 实时预览）；
3. 点击编辑区左下角眼睛图标（或标题栏眼睛图标），回到 **只读预览**；
4. 太阳 / 月亮图标（或标题栏主题图标）切换编辑与预览的深浅配色；
5. 面板图标按钮隐藏右侧实时预览，让编辑器占满整个面板（沉浸式编辑），再次点击恢复；
6. 需要直接改源码时，点击标题栏 `</>` 图标，或执行命令 **Remons Markdown: 以文本编辑器打开**，
   切回 VSCode 文本编辑器；在文本编辑器中点击标题栏眼睛图标（或右键 → 打开方式）可再次打开可视化编辑器。

## 特性

- Markdown 可视化编辑 + 实时预览，内容自动同步回文件；保存 / 撤销 / 脏标记 / 热退出全部由 VSCode 文本文档机制托管；
- 深色（默认）/ 浅色 / 跟随 VSCode 三种主题模式，切换跨文件、跨会话记忆；
- 只读预览、可视化编辑、文本编辑器三态可随时切换；沉浸式编辑隐藏预览面板；
- highlight.js 全量语言高亮；内置本地 KaTeX，公式离线可渲染；Mermaid 图表由组件库运行时从 npmmirror CDN 加载（需联网）。

## 命令与标题栏按钮

命令可在命令面板（`Ctrl/Cmd + Shift + P`）搜索 `Remons Markdown` 调用，多数也挂在编辑器标题栏（`editor/title`）
及编辑器 / 资源管理器右键菜单上。

| 命令 ID | 说明 | 出现位置 |
| --- | --- | --- |
| `remonsMarkdownEditor.modeEdit` | 切换到可视化编辑 | 标题栏（当前非编辑态时）、右键 |
| `remonsMarkdownEditor.modePreview` | 切换到只读预览 | 标题栏（当前为编辑态时）、右键 |
| `remonsMarkdownEditor.openSource` | 以 VSCode 文本编辑器打开 | 标题栏、右键 |
| `remonsMarkdownEditor.toggleTheme` | 切换深色 / 浅色（广播到所有已开面板） | 标题栏、右键 |
| `remonsMarkdownEditor.toggleImmersive` | 切换沉浸式编辑（隐藏 / 显示预览） | 标题栏（编辑态）、右键 |
| `remonsMarkdownEditor.openPreview` | 以可视化编辑器打开 | 文本编辑器标题栏、右键、资源管理器右键 |

标题栏按钮的显隐由两个上下文键驱动：`remonsMarkdownEditorActive`（当前是否处于可视化编辑器）、
`remonsMarkdownEditorMode`（当前 `preview` / `edit`），由扩展宿主在面板可见性 / 模式变化时通过 `setContext` 维护。

## 设置项（Settings）

| 配置键 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `remonsMarkdownEditor.defaultMode` | `preview` \| `edit` | `preview` | 打开文件时默认进入的视图模式 |
| `remonsMarkdownEditor.theme` | `dark` \| `light` \| `auto` | `dark` | 主题模式；运行时切换会用 globalState 覆盖此默认值 |
| `remonsMarkdownEditor.showPreview` | boolean | `true` | 是否显示实时预览面板 |
| `remonsMarkdownEditor.immersive` | boolean | `false` | 是否默认进入沉浸式编辑（编辑态下隐藏预览） |
| `remonsMarkdownEditor.fullscreen` | boolean | `false` | 是否显示全屏按钮 |

> 主题与沉浸式：设置项提供初始默认值，用户在界面里的切换会记入 `globalState` 并在后续打开时优先沿用，
> 因此「记住上次选择」与「配置默认值」两者并存。

如需让 `.md` 恢复为 VSCode 文本编辑器默认打开，可在设置里把 `workbench.editorAssociations` 的 `*.md`
关联为 `"default"`，或在文件上右键 → **打开方式…** → 选择文本编辑器。

## 工作原理（架构）

```
VSCode TextDocument  ←→  extension.ts（CustomTextEditorProvider）  ←→  Webview（React: MarkdownEditor）
```

- 扩展实现 `CustomTextEditorProvider`，`retainContextWhenHidden: true` 保证切走 Tab 再切回不丢编辑现场；
  `supportsMultipleEditorsPerDocument: false` 禁止同一文档开多个可视化编辑器以避免同步冲突。
- **内容同步**：Webview 侧编辑变化上报 `edit`，扩展用整篇替换的 `WorkspaceEdit` 写回 TextDocument，
  从而复用 VSCode 的撤销 / 保存链路；写回时置 `suppressNextDocumentChange` 回环抑制标志，避免外部
  `onDidChangeTextDocument`（撤销、磁盘刷新等）来源的更新被误当成用户编辑再推回 Webview 导致光标重置。
- **消息协议**（见 `src/messages.ts`）：
  - Webview → 扩展：`ready`、`edit`、`modeChanged`、`themeChanged`、`immersiveChanged`；
  - 扩展 → Webview：`load`（首帧内容 + 配置）、`update`（外部改动同步）、`setMode`、`setTheme`、`setImmersive`。
  - 主题 / 沉浸式切换会通过 `broadcastToPanels` 广播到所有已打开面板，保持多页签一致。

## 开发

```bash
npm install --registry=https://registry.npmmirror.com

npm run build          # esbuild 产出 dist/（扩展宿主 CJS + Webview IIFE + 字体/CSS 资源）
npm run watch          # 监听增量构建
npm run compile        # tsc 类型检查（--noEmit）
```

构建要点（`esbuild.js`）：扩展宿主以 `platform: node` / `format: cjs` 打包、`vscode` 作为 external；
Webview 以 `platform: browser` / `format: iife` 打包 React 与 `remons-markdown-editor`，`katex.min.css`
经 `url()` 引用的 woff/woff2/ttf 字体由 esbuild 以 `file` loader 拷贝到产物目录。

在 VSCode 中按 **F5** 启动「扩展开发宿主」窗口调试；改动源码后需重新构建再重载开发宿主窗口。

## 打包与发布

```bash
npx @vscode/vsce package --no-dependencies   # 产出 .vsix（依赖已随 esbuild 打进 dist，无需打包 node_modules）
```

## 相关仓库

- [vscode-plugins](https://github.com/liRemons/vscode-plugins) — 本插件所在仓库（可能包含其他 VSCode 插件）
- [markdown-editor](https://github.com/liRemons/markdown-editor) — 插件底层依赖的 React Markdown 编辑器组件库

> 详细设计、依赖调研与实现说明见 [docs/技术文档.md](https://github.com/liRemons/vscode-plugins/blob/main/markdown-editor-extension/docs/%E6%8A%80%E6%9C%AF%E6%96%87%E6%A1%A3.md)。
