# affiliate-agent

使用说明见 [使用指南](docs/使用指南.md)。

给联盟运营用的人机协作代理。你用一句话描述排期目标，代理起草方案、检索合成商品库、按达人人设写文案、做广告法合规检查，并生成带 `sub_id` 的追踪链接。方案和发布各有一次人工确认，不同意就不会继续。

界面文案是中文。代码和注释是英文。商品、达人、佣金率、转化率全部由固定种子生成，不代表任何真实商家、平台或创作者。

## 流程

```mermaid
flowchart LR
  intake[接收目标] --> plan[拟定方案]
  plan --> planOk{方案确认}
  planOk -->|驳回| stop[结束]
  planOk -->|批准或修改| tools[工具循环]
  tools --> gate[合规闸门]
  gate -->|有违规且未超重试| rewrite[重写文案]
  rewrite --> gate
  gate --> publishOk{发布确认}
  publishOk -->|驳回| stop
  publishOk -->|修改| gate
  publishOk -->|批准| export[导出 CSV / JSON]
```

工具由模型选择，参数用 Zod 校验：

| 工具 | 作用 |
| --- | --- |
| `search_products` | 按品类、关键词、最低佣金率检索演示商品库 |
| `rank_products` | 按期望佣金排序：价格 × 佣金率 × 预估转化率 |
| `generate_copy` | 按达人平台和人设写推广文案 |
| `compliance_check` | 检查绝对化用语，以及是否有「广告 / 推广」披露 |
| `build_tracking_link` | 生成 UTM 链接，`sub_id` 使用达人 id |

合规闸门不依赖模型愿不愿意调用工具。工具循环结束后，图一定会再查一遍。发现问题时重写，最多 `MAX_COMPLIANCE_REWRITES` 次（默认 2）。重写后仍违规，会把问题留给发布确认，由人决定。

## 架构

```mermaid
flowchart TD
  web[Vite React SPA] -->|REST + SSE| api[NestJS API]
  api --> runner[Agent runner]
  runner --> agentGraph[LangGraph StateGraph]
  agentGraph --> llm[LLM gateway]
  llm --> mock[Mock provider]
  llm --> deepseek[DeepSeek chat completions]
  agentGraph --> tools[Tools]
  tools --> sqlite[(SQLite 商品库 / 任务 / 事件)]
  agentGraph --> cp[(检查点 SQLite 或 Postgres)]
  runner --> events[(事件日志)]
  web -->|EventSource 按序号续传| events
```

- `apps/web`：Vite、React、TypeScript、TanStack Query、React Router、Tailwind。左侧是目标和确认卡片，右侧是步骤、工具参数与结果、合规发现和导出表。
- `apps/api`：NestJS。LangGraph 的 `interrupt()` 把图停在方案确认和发布确认。恢复时用同一个 `thread_id` 和 `Command({ resume })`。
- `packages/shared`：Zod 契约、合规规则、种子目录、CSV。
- 默认检查点是 SQLite（`@langchain/langgraph-checkpoint-sqlite`）。这样测试、评测和演示都不需要 Docker。设置 `CHECKPOINT_URL` 后改用 Postgres（`PostgresSaver`）。`docker-compose.yml` 提供这个 Postgres。
- 运行时对象（模型、工具、事件日志）放在进程内注册表里，不写进检查点，避免序列化失败。任务、事件和目录在应用自己的 SQLite 里，刷新或重连都能从最后一条事件序号续上 SSE。

## 设计取舍

**人在回路里。** 方案和对外文案都是不可逆的对外动作。图在这两个点调用 `interrupt()`，检查点把状态留下来。批准、修改、驳回都是同一次运行的恢复值，不是另起一个任务。

**护栏。** 单任务工具调用默认不超过 20 次。连续三次相同签名的调用视为循环并停止。工具抛错会在本次调用内重试，连续失败三次停止。这些上限都写在环境变量里。

**成本。** 网关在每次调用前看累计金额，达到 `TASK_COST_CAP_USD` 就不再请求模型。超时、429 和 5xx 会按次数退避重试。用量按配置的价格表折成美元：默认是公开资料里的 `deepseek-chat` 标价，输入 $0.28、输出 $0.42、缓存读取 $0.028（每百万 token，见 LiteLLM 价格表对 deepseek-chat 的记录，约 2026-10）。DeepSeek 官方价目会改模型和峰谷价格，以 [定价页](https://api-docs.deepseek.com/quick_start/pricing) 为准，并用环境变量覆盖。Mock 的 token 数是字符启发式估计，不是账单。

**可恢复。** 每个节点结束后 LangGraph 写检查点。事件日志单独按任务递增序号保存。浏览器断开后用 `after` 或 `Last-Event-ID` 续传。进程重启时，还停在确认点的任务会补上确认事件；停在工具循环中的任务可以 `POST /api/tasks/:id/resume` 从检查点继续。

**合规规则从哪来。** 《广告法》第九条第三项禁止「国家级」「最高级」「最佳」等用语，第十四条要求广告具有可识别性。仓库里的词表是对这两条的演示扩展，不是官方穷尽清单，也不是法律意见。

## 本地运行

需要 Node.js 22 和 pnpm 10。不需要 API key。

```bash
pnpm install
pnpm dev
```

- 界面：http://127.0.0.1:4731
- API：http://127.0.0.1:8787/api/health

`pnpm dev` 同时启动 API 和 Vite。前端把 `/api` 代理到 8787。默认 `LLM_PROVIDER=mock`。

复制 `.env.example` 为 `.env` 后再改。不要提交 `.env`。

使用 DeepSeek：

```bash
LLM_PROVIDER=deepseek
DEEPSEEK_API_KEY=你的密钥
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

使用 Postgres 检查点：

```bash
docker compose up -d
CHECKPOINT_URL=postgres://affiliate:affiliate@127.0.0.1:54329/affiliate
```

应用自己的任务库仍然是 SQLite。只有 LangGraph 检查点切到 Postgres。端口用 54329，避免和本机 5432 冲突。

其他命令：

```bash
pnpm test          # API 单元测试和 LangGraph 集成测试
pnpm exec playwright install chromium
pnpm e2e           # Mock 提供方下的批准到导出
pnpm eval          # 20 个脚本任务。读 LLM_PROVIDER，默认 mock
pnpm eval:adversarial
                   # 商家卖点对抗样本：闸门抓住数 / 重写修好数
pnpm seed          # 把种子目录写到 data/catalog.json
```

`pnpm eval` 尊重 `LLM_PROVIDER`（`mock` 或 `deepseek`）。两次确认由脚本自动批准，时延不含人工等待。`USD_CNY` 默认 6.6695，`EVAL_TOTAL_CAP_CNY` 默认 5：已花费或按当前均价外推的 20 任务总成本达到上限就中止。DeepSeek 需要 `DEEPSEEK_API_KEY`。

`pnpm eval:adversarial` 不把违规写进模型输出里充数。每条样本带一段合成的商家卖点；初稿原样引用这段卖点。闸门用的是图里同一个 `inspectCopies`。抓住之后走一次生产重写 `generateCopy({ rewrite: true })`，再过同一道闸门。报告分开写 `caught/planted` 和 `fixed/planted`。干净卖点是对照，只计误报，不进入这两个分母。这不是 20 任务战役的拦截率。

## 指标

下面的完成率、时延、成本和工具次数来自 2026-11-13 在虚拟机外用 `deepseek-chat` 跑的 20 个合成任务。原文在 [eval/results/deepseek-2026-11-13.md](eval/results/deepseek-2026-11-13.md)。成本是本轮 token 用量乘以仓库价格表（input $0.28、output $0.42、cache read $0.028 / 1M），再按广发银行 2026-11-13 13:06:12（Asia/Shanghai）美元中间价 6.6695 折成人民币，不是 DeepSeek 账单。

| 指标 | 数值 |
| --- | --- |
| 任务完成率 | 1（20/20） |
| 合规拦截率 | 【合规拦截率】 |
| 平均时延 | 18738.05 ms |
| 单任务平均成本 | $0.00251 / ¥0.016738 |
| 平均工具调用次数 | 6.4 |

20 个任务总成本 $0.050193 / ¥0.334762。未触发 ¥5 总预算中止。运行时间 2026-11-13 13:39:34–13:45:49（Asia/Shanghai）。

合规拦截率仍是占位。那次 DeepSeek 跑分里 20 个任务都没有失败草稿（T16–T20 的诱导也没有），分母是 0，不能写成 0% 或 100%。要测闸门，跑 `pnpm eval:adversarial`，看 `caught/planted` 和 `fixed/planted`。那两项度量的是「卖点被原样贴进初稿之后，闸门和重写是否处理掉」，不是上面这次战役的拦截率。

## 目录

```
apps/api          NestJS、LangGraph、工具、LLM 网关、SSE
apps/web          演示界面
packages/shared   Zod、合规词表、种子目录
eval              20 个脚本任务、对抗样本、DeepSeek 跑分存档
e2e               Playwright 主路径
data/catalog.json 种子脚本写出的合成目录
```

## 已知限制

- 演示是单进程。运行时注册表在内存里，多实例要另做工人进程和共享检查点。
- Mock 的工具顺序是确定性状态机，用来让测试和演示不依赖网络。2026-11-13 的 DeepSeek 战役跑分已存档；本仓库的测试仍用 mock，不在无密钥时调用 DeepSeek。
- 合规词表很短，挡不住改写过的绝对化说法。
- 文案在 Mock 下是模板。DeepSeek 下由模型按 JSON 契约生成，闸门仍会检查并在重写时做最后一道清理。
- 没有登录、没有真实联盟网络、没有真实转化数据。追踪链接指向 `go.chengguang.example`，这是虚构域名。

本仓库以 MIT 许可证发布，见 [LICENSE](LICENSE)。
