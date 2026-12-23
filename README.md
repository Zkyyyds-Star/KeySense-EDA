# KeySense EDA · ADC 按键误触检测与电阻优化助手

#嘉立创EDA AI生态热身赛

**同时按下两个键，单片机会把它认成第三个键吗？** 在共用上拉的独立分压支路里，2 kΩ 和 3 kΩ 两个键同时闭合，等效电阻正好是 1.2 kΩ。若另一个键也接了 1.2 kΩ，只看一次静态读数就分不清这两种情况。

KeySense 读取嘉立创 EDA 专业版的实际引脚网络，找出可能误判的按键，列出只换一只电阻的候选方案，并逐一复算整个按键组。项目参加工具生态赛道，计算在本地完成，无需模型账号。

**[在线试用](https://zkyyyds-star.github.io/KeySense-EDA/KeySense.html)** · **[演示视频及简介](https://zkyyyds-star.github.io/KeySense-EDA/)** · [下载单文件离线版](https://github.com/Zkyyyds-Star/KeySense-EDA/raw/refs/heads/master/docs/KeySense.html) · [视频备份](docs/demo.md) · [目标验收表](docs/validation.md)

![来自冲突案例的检测报告，SW1 和 SW2 同时按下的读数与 SW3 重叠](docs/screen-conflict.png)

## 用一分钟试一次

1. 在浏览器打开下载好的 `KeySense.html`。默认示例来自仓库内的嘉立创工程 Board1。SW1 与 SW2 同时按下时，和 SW3 单独按下都可能读到 **428–449**。
2. 在“换阻试算”里选择 R4 的 1.1 kΩ 方案。SW3 的范围变为 396–416。切到“换阻复检”，这次读的是另一张实际原理图 Board2 的网表。核对最小间隔 **11 个空码**。
3. 切换“异常接线”。SW3 的一个引脚悬空，工具会停在“待复核”。点击“下载交互报告”可保存整个案例及可选方案。

检查自己的设计时，在嘉立创 EDA 专业版从原理图导出嘉立创专业版格式的 `.enet`，点击“打开 .enet 网表”。展开“检查参数”，填写采样网络、电源、地和预期按键数。自定义文件由浏览器在本地解析，不上传。

## 命令行与真实工程

安装 Node.js 22 或更高版本，下载仓库后在根目录运行以下命令。只使用 Node 内置模块，无需安装依赖。

```sh
node demo.mjs
node --test
node cli.mjs examples/conflict.enet --net ADC_KEY --bits 12 --margin 2 --expect 3
```

第一条命令生成四对 HTML 和 JSON 文件，预期显示 `4 / 4 案例符合预期`。打开 `out/conflict.html` 查看原值和换阻试算。第三条命令会报告冲突，退出码为 1。

安装支持 CLI 的嘉立创 EDA 专业版后，保留完整文件夹工程，用下面的命令直接复查第一张板。已验证 Windows、Node.js 24.16.0、嘉立创 EDA 4.1.128。导出用到 `waitForAllDocsConsistent`，建议使用 4.1.118 或以上版本。若客户端不在 PATH，请用 `--cli` 或环境变量 `LCEDA_CLI` 指定其可执行文件路径。

```sh
node cli.mjs examples/KeySense-ADC-3keys/KeySense-ADC-3keys.eprj3 --sheet Board1 --expect 3
node tools/verify-project.mjs
```

工具取磁盘上已保存的版本，复制工程设计文件到临时目录，用独立的无界面会话打开副本，等图页加载完成后调用 `eda.sch_ManufactureData.getNetlistFile('KeySense','JLCEDA')`。结束后关闭本次会话。多板时用 `--sheet` 指定板名、原理图名或图页 UUID；导出范围为所选原理图。原工程不写回。

| 原理图 | 可单独运行的网表命令 | 预期 |
| --- | --- | --- |
| Board1 | `node cli.mjs examples/conflict.enet` | SW1 + SW2 与 SW3 发生冲突，重叠 22 个码值 |
| Board2 | `node cli.mjs examples/fixed.enet` | R4 换成 1.1 kΩ，最少 11 个空码 |
| Board3 | `node cli.mjs examples/normal.enet` | R4 为 1.5 kΩ，最少 72 个空码 |
| Board4 | `node cli.mjs examples/broken.enet` | SW3 悬空，待复核 |

退出码 `0` 表示未发现受检冲突，`1` 表示有重叠，`2` 表示证据不足或超出适用范围，`3` 表示输入或执行失败。报告默认写到 `out/`，同名运行会更新报告，可用 `--out` 分目录保存。

## 检测条件与限制

- **电路。** 单个上拉，1–16 条独立支路，每条由一只电阻和一只常开双端按键串联接地。支持 R 编号的电阻，以及带按键描述的 SW、KEY、S 或 K 编号开关。请核实触点类型。电阻串梯形、矩阵键盘、多路复用和其他负载需要单独建模。
- **接线。** 默认网络为 ADC_KEY、VCC、GND，可用 `--net`、`--vcc`、`--gnd` 改名。只有确认 MCU 采样脚为高阻且未开内部上下拉时，才能用 `--sense U1.3` 声明该输入。只沿采样网络查找支路。填写 `--expect 3` 可发现整条支路断开导致的数量缺失，仍需核对位号。
- **读数。** ADC 参考与上拉同源。计算阻值容差端点，向外取整，默认 12 位、额外 ±2 码。容差缺失时需复核，可用 `--tolerance 1` 只给空值补充 ±1%。双键先并联再分压。区间有交集就提示风险，未计入开关电阻、抖动和采样动态。
- **优化。** 比较单键与单键、双键以及空闲状态。未检查双键之间或三键以上的区分能力。在原支路阻值一半至两倍内搜索 E24 值，最多列出五项不含冲突的候选，优先相对改动小的方案。试算沿用原容差，改图后仍应复验固件阈值和实物。

## 验收资料与开发

[四板工程](examples/KeySense-ADC-3keys) · [原理图](docs/conflict.png) · [EDA 连接及设计规则检查记录](docs/eda-evidence.json) · [实跑命令及输出](docs/transcript.json) · [手算和验收表](docs/validation.md)

运行 `node tools/build-web.mjs` 从同一套计算与报告模块重新生成离线工具。上游接口见[嘉立创 EDA 命令行指南](https://prodocs.lceda.cn/cn/api/guide/cli.html)和[专业版网表格式](https://github.com/easyeda/easyeda-netlist-format/blob/main/easyeda-pro-netlist-format.md)。

欢迎提交可复现的使用反馈。请提供工具版本、简化接线、预期结果和实际结果，勿提交保密工程或个人信息。

本仓库原创软件采用 [MIT 许可证](LICENSE)。嘉立创 EDA 客户端、器件库及相关第三方资料的权利归原权利人所有。
