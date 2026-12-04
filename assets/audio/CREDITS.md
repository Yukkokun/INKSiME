# 音频素材出处

这些不是合成音，是从真实录音里切出来的片段。**全部为 CC0 或公有领域**，
可以自由用于商用与再分发，无需署名（署名信息保留在这里，仅为可追溯）。

处理流程见 `build/build-audio.mjs`：解码 → 高通/低通/陷波 → 切出最密的连续段 →
归一化 → 编码为 22.05kHz 单声道 MP3（56kbps）。

| 文件 | 用途 | 原始素材 | 作者 | 授权 |
| --- | --- | --- | --- | --- |
| `write-soft.mp3` | 日记 / 笔记的书写声 | [Writing with feltpen.ogg](https://commons.wikimedia.org/wiki/File:Writing_with_feltpen.ogg) | stephan | 公有领域 |
| `write-crisp.mp3` | 贴纸 / 待办的书写声 | [Pencil scratchings.ogg](https://commons.wikimedia.org/wiki/File:Pencil_scratchings.ogg) | gypsygirl | 公有领域 |
| `press.mp3` | 贴纸按下去 | [Turning a page.ogg](https://commons.wikimedia.org/wiki/File:Turning_a_page.ogg) | planish | 公有领域 |
| `peel.mp3` | 揭背胶 / 拿起贴纸 / 拖到回收站上方 | [Sticky tape.ogg](https://commons.wikimedia.org/wiki/File:Sticky_tape.ogg) | stephan | 公有领域 |
| `page.mp3` | 翻页（日历翻月、手账翻页）、合上本子 | [Turning a page.ogg](https://commons.wikimedia.org/wiki/File:Turning_a_page.ogg) | planish | 公有领域 |
| `slide.mp3` | 抽屉开合（编辑面板）、铺开新纸 | [Book paper pages assorted.ogg](https://commons.wikimedia.org/wiki/File:Book_paper_pages_assorted.ogg) | stephan | 公有领域 |
| `click.mp3` | 手动保存：扣上笔帽 | [Pen dropped.ogg](https://commons.wikimedia.org/wiki/File:Pen_dropped.ogg) | Kapoios2026 | CC0 |
| `seal.mp3` | 时间胶囊拆封 | [Food wrapper crumpling.ogg](https://commons.wikimedia.org/wiki/File:Food_wrapper_crumpling.ogg) | — | 公有领域 |

原始 ogg 文件共约 5 MB；需要重新生成时，
`build/fetch-audio.mjs` 会按上面的标题重新下载并校验授权。

撕纸、入桶、取回、勾选这些短促音效仍然是实时合成的——
现有素材里没有干净的撕纸录音，勉强用"翻页"替代反而更不像。
