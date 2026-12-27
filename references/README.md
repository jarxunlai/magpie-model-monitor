# v0.5.0 的公共数据与更新验证

## 版本与许可

- 数字指纹使用 [Dubias 固定提交](https://github.com/Ikaleio/dubias/tree/fec1f13a4a747eddbe6b787dd07d4d70a6eb5c08) 对应的 `lmfpd-data 0.0.1797940686959` 和 `lmfpd-sdk 0.4.0`。本目录的 `public.json` 只含型号、来源、档位、测试计数等汇总，由 [summarize](../src/reference.ts) 从同一提交的公开参考数据生成，回放核对后随包发布。内置版本号按 npm 包标记，后续下载版本按 Git 提交标记。
- 分词器参考文件 [tokenizer_bank.json](https://github.com/Ikaleio/dubias/blob/fec1f13a4a747eddbe6b787dd07d4d70a6eb5c08/data/tokenizer_bank.json) 构建于 2026-09-30，含 62 类、72 个可选探针。随插件固定发布。数字指纹库检查不会替换分词器文件或评分代码。
- [src/dubias](../src/dubias) 包含相同提交中的 [tokenizer-bank.ts](https://github.com/Ikaleio/dubias/blob/fec1f13a4a747eddbe6b787dd07d4d70a6eb5c08/shared/tokenizer-bank.ts) 和 [tokenizer-posterior.ts](https://github.com/Ikaleio/dubias/blob/fec1f13a4a747eddbe6b787dd07d4d70a6eb5c08/shared/tokenizer-posterior.ts)。本地只调整 TypeScript 类型导入的扩展名，许可见 [MIT 原文](LICENSE-Dubias)。本插件固定使用 10 个共同探针和首尾两次基准，逐题经过 Magpie 的账号核验与预算控制，和上游自适应请求流程有所不同。

## 检查与切换

模型检测与更新分开运行。「每天检查一次」默认开启，在常驻服务启动时和后续每十分钟核对上次尝试时间，间隔至少 24 小时。手动检查独立触发。只向 GitHub 的 `api.github.com`、`raw.githubusercontent.com` 查询上游版本与公开文件，不带本机模型、账号、网关令牌或检测结果。网络和 GitHub 限额可能影响检查，不影响现有本地评分。

1. 检查时获取官方仓库 main 对应提交和该提交下的留出报告，比较参考库摘要。发现新版只提示，不自动切换。
2. 点击「下载并验证」后，按确定的提交下载原始参考库、参考批次、检测器、公开测试报告和测试样本。逐个核对 Git 对象标识和文件长度，校验参考库、参考批次和测试样本的 SHA-256，并由 SDK 核对检测器和型号清单的一致性。仅下载数据，不安装远程代码。
3. 使用新检测器在本机回放公开测试，核对每个完整组的第一候选、首轮和补采后统计。回放失败时保留原版本。完整性核验也不能证明上游标签对应的实际权重。
4. 本机只保存精简清单、检测器和汇总到 `%LOCALAPPDATA%\MagpieModelMonitor\public-banks`。确认覆盖变化和回放结果后再切换。SQLite 保存当前、待选和上一版的指向及摘要。执行中禁止切换，旧预览遇到版本变化需要重建。重启后发现本地更新文件损坏，会改用内置快照。
5. 新批次保存指纹库版本和摘要，保留每轮候选、样本数与参考信息。旧批次不重算。新库的命中率只对应新版本的公开样本，不能作为降智检出率。

## 开发验收

在开发目录构建后运行 `node scripts/verify-public.mjs`，或使用本机 Magpie Bun 执行同一脚本。脚本使用新建的临时数据库，模拟当前版本较旧，实际下载并验证官方最新数据，测试暂存、切换、重开和回退。它不连接用户网关。传入目录参数时从目录读取 `latest.json`、`samples.jsonl`、`unified_bank.json`、`unified_reference.jsonl`，并使用当前构建的检测器，适用于核对内置快照。回放结果见[公开样本统计](../docs/experiments/2026-12-25-holdout-replay.json)。
