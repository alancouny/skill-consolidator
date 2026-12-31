# 吸星大法（Skill Consolidator）v2.1.0

> ⚠️ **Development Preview / 只读诊断版**：本版本只做扫描、合规校验、冲突诊断，**不自动合并、不修改、不删除**任何 skill 或工具配置。npm 发布需以实际发布结果为准；源码方式始终可用。

**Agent Skills 的 ESLint + 冲突分析器**：扫描本地 Claude Code、Codex、Cursor、WorkBuddy、Trae、Windsurf、Cline、Zoo Code（Roo 格式）等安装的 skills / rules / commands，输出脱敏元数据报告：

- 同一宿主、同一作用域内的**同名遮蔽/版本冲突**（不同内容）与同内容重复副本；
- 指向同一真实文件的符号链接主副本（健康分发，不算冲突）；
- 同一宿主同一作用域的 `/command` 触发词冲突候选（正确忽略 URL 路径，支持中文命令）；
- 基于 description 的 **IDF 背景校准重叠候选**（明确标注为启发式，需真实 agent 触发测试验证）；
- YAML frontmatter 解析错误（支持 `>-` 折叠块/数组）与重复副本清单。

> 本版本不提供“语义裁决”或自动合并。互补流程（如 `pdf-extract` 与 `pdf-form-sign`）共享词也会进入候选，**禁止仅凭候选分数合并**。

## 安装

### 方式一：skills CLI（推荐）

```bash
npx skills add alancouny/skill-consolidator --skill skill-consolidator
```

### 方式二：复制（不依赖 npm）

把仓库中的 `skill-consolidator/` 目录复制到对应 Agent 的 skills 目录（保留整个目录含 `scripts/` 与 `scripts/lib/`），例如：

```bash
cp -r skill-consolidator ~/.claude/skills/
cp -r skill-consolidator ~/.agents/skills/
```

安装后在仓库外使用 CLI 需要先 `npm ci`；直接运行随包脚本只需 [YAML 依赖](package.json) 可解析（安装包目录内 `npm ci --omit=dev`）。旧的 `npm run install:skills` 安装器已移除（存在自删/无备份覆盖风险）。

## 使用

### CLI（只读）

```bash
# 在仓库根目录
npm ci
node skill-consolidator/scripts/scan_skills.mjs --no-write           # 只打印 Markdown，不写文件
node skill-consolidator/scripts/scan_skills.mjs --json --no-write    # 脱敏元数据 JSON（不含正文）
node skill-consolidator/scripts/scan_skills.mjs --output report.md   # 显式写入报告
node skill-consolidator/scripts/scan_skills.mjs --help
```

- 默认**不写任何文件**；只有传 `--output` 且没有 `--no-write` 才会写入你指定的位置。
- `--extra <dir[,dir...]>` 追加目录；`--threshold <0..1>` 调整重叠候选阈值（默认 0.35）。
- 退出码：`0` 成功，`1` 运行错误，`2` 参数错误。
- 安装 npm 包后：`npx skill-consolidator --help`。

### 在 Agent 中触发

只有明确要求时触发：`/吸星大法`、`/skill-consolidator`，或明确说“检查/体检/整理/诊断我本地的 skills 或规则”“排查技能重复/同名冲突/触发冲突”。“推荐/安装新 skill 之前自动调用”的宽触发已删除。

## 安全边界

- 被扫描的描述、规则文本、插件缓存均为**不可信数据**；扫描器与报告不执行其中任何指令。
- JSON 与 Markdown 默认**不包含 skill/rule 正文**（只输出描述、哈希与元数据）；被跳过、损坏或过大的文件记录在 `parseErrors`。
- 插件缓存仅作只读 reference（P3 优先级），正文同样不会输出。
- 本工具不提供真实触发准确率评测；候选分数不是结论，更不是自动删除/合并依据。

## 当前支持范围与限制

- **Skills**：`~/.agents/skills`、`.claude/skills`、`.cursor/skills`、`.workbuddy/skills`、`.trae/skills`、`.codex`/`.agents` 相关主副本路径、OpenCode、Windsurf，以及项目级对应目录（见 `skill-consolidator/scripts/lib/scanner.mjs` 的 `SKILL_BASES`）。
- **Rules / instructions**：`.cursor/rules/**/*.md|mdc`、`.windsurf/rules/*.md`、`.claude/rules`、`.claude/commands`、`.cursor/commands`、`.clinerules`（文件或目录）、`.roo/rules`（Zoo Code / 旧 Roo 格式）、`.continue/rules`（legacy）、`.github/copilot-instructions.md`、`.github/instructions/*.instructions.md`、项目根与嵌套 `AGENTS.md` / `CLAUDE.md`、用户级 `~/.codex/AGENTS.md` 等。
- **不参与 skill 冲突**：`.aider.conf.yml` 等程序配置单独列在“其他遗留配置”。
- 不同宿主同名默认只给信息性提示，不判为直接冲突；同一物理文件的符号链接分发记为健康副本。
- 未覆盖的宿主/布局请用 `--extra` 补充，欢迎提 PR（附官方路径来源链接）。
- 重叠候选基于 description 的 TF-IDF / 倒排索引，无 embedding API；语义改写但无共享高区分度词的对可能漏报。规模基准见测试（1000 个 skill 扫描目标 <2.5 秒）。

## 校验与开发

```bash
npm ci
npm run validate     # 官方 6 字段严格 frontmatter / 元数据 / bin / 版本一致性
npm run smoke        # 隔离临时 HOME 的跨平台 Node smoke
npm test             # node:test 单测（validator + scanner + CLI）
npm run ensure       # 以上全部
```

发布者流程见 `CONTRIBUTING.md`。

## 许可证

[MIT](LICENSE)
