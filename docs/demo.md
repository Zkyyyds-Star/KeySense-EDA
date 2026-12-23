# KeySense · ADC 按键误触检测与电阻优化助手

#嘉立创EDA AI生态热身赛

[观看 76 秒演示视频](https://github.com/Zkyyyds-Star/KeySense-EDA/raw/refs/heads/master/docs/KeySense-demo.mp4) · [下载单文件离线工具](https://github.com/Zkyyyds-Star/KeySense-EDA/raw/refs/heads/master/docs/KeySense.html) · [目标验收表](validation.md)

面向在一个 ADC 上复用多颗按键的开发者。视频按实际运行记录回放命令和标准输出，结合嘉立创 EDA 导出的电路图和 KeySense 交互报告展示复核过程。中文字幕，无配音。

| 时间 | 操作与证据 |
| --- | --- |
| 00:00 | 识别共用上拉与三个按键支路 |
| 00:14 | 从 Board1 读取网表，对照 [命令输出](transcript.json) |
| 00:23 | 定位 SW1 + SW2 与 SW3 的重叠区间 |
| 00:31 | 预览 R4 改为 1.1 kΩ |
| 00:38 | 在 Board2 独立复检并对照 11 个空码 |
| 00:51 | Board3 正常设计与 Board4 断线复核 |
| 01:08 | 离线复现与适用范围 |

在仓库根目录运行 `node demo.mjs`，即可生成同一组报告。检测仅覆盖规定拓扑下的静态分压，不能代替实物验证。
