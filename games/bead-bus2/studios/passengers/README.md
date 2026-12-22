# 乘客工作台

源码位于 `games/bead-bus2/studios/passengers/`，本机页面写入 `apps/web/studios/bead-bus2/passengers/`。直接维护对应子页，勿手改生成文件。

在 ERP4 根目录运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers`，从「生产 → 游戏工作台」进入本页。

| 要判断的问题 | 打开页面 | 查看方式 |
| --- | --- | --- |
| 轮廓和比例 | model.html 或首页 | 拖动旋转，切白模和剪影 |
| 手臂鼓包来自造型还是姿势 | bodies.html | 对照未变形网格、屈肘近景、站姿和跑步，查看同一帧的实际俯视图 |
| 头下露出的轮廓 | compare.html | 调节头型，比较站姿、头深、镜头与显示比例，检查密排缺口和八帧跑姿 |
| 摆臂、迈步和穿插 | motion.html | 暂停后逐帧查看八步，可单独打开骨骼辅助线 |
| 前排手脚露多少 | camera.html | 先按相同站姿对照各档整身俯角，再切换头身分层，分别调角度和中心间距 |
| 明暗和高光 | material.html | 在着色模式调整主光、粗糙度与颜色 |
| 拼画和跑动 | level.html | 按游戏图集帧规格染色，观察密排缺口，比较固定路程内的步态 |
| 同色块有格线、头顶太平 | [密排材质 A–D](http://127.0.0.1:5400/studios/bead-bus2/passengers/level.html?finish=1) | 切换四关、两款、覆盖比例和起跑，检查白色接缝与深色反光 |
| 实际交付了什么 | delivery.html | 检查所属册、模型摘要、商店图、灰度图集、高光图和可选历史截图 |

例如打开[头部 80°、身体 62° 的试算](http://127.0.0.1:5400/studios/bead-bus2/passengers/camera.html?head=80&body=62)，调到期望画面后点「复制链接」。需要指定某一帧时先暂停。链接复现同一站点当前素材下的参数，无法冻结未来被替换的模型。造型、动作和材质三页之间切换会沿用刚调过的俯角、旋转与缩放。取景页使用独立镜头。恢复默认只重置当前页的参数。分层取景会先画身体再叠头部，仅用于研究遮挡。并排时每个角度都展示两版站姿。可临时隐藏头部观察手脚，队列中的烘焙图不受影响。工作台按站立帧第 20 行（从 0 计）的头宽换算格距，并校验正式款配置。关卡模拟用直线比较节奏，不执行关卡规则。最终画面和时序在 Cocos 验证。

## 密排材质

打开[第 1 关瓢虫](http://127.0.0.1:5400/studios/bead-bus2/passengers/level.html?finish=1&art=1)或[第 2 关满幅](http://127.0.0.1:5400/studios/bead-bus2/passengers/level.html?finish=1&art=2)，展开「画作比例对照」。从左到右比较方格原稿、局内投影和 D 组小人。三张图都保留数据空格，局内格距按样本取景参数试算。原稿按展示框等比放入，只用于核对轮廓。

在关卡页选择「密排材质 A–D」。A 是旧版染色和覆盖，B 在有透明黑留边的头顶恢复边色，C 加弧面和方向光，D 加反光并采用游戏的默认覆盖。先看同色块能否连成完整画面，再看单人、缺口、手脚和起跑。用 D 的覆盖选项区分宽度和光泽的影响。工作台按两倍像素密度用 着色参考快照和四幅画作样本模拟，起跑循环只走八帧示意，真实出列和上车在 Cocos 验证。

需要分辨网格造型的影响时运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers --dome`。从两款已交付原件的副本重塑倒角和拱顶，调整灯光并重烘九帧，选择「鼓面重烘 · 试样」只替换 C、D 的灰度图，沿用原高光图。需要本机 Docker 已缓存原件所用的 ERP4 制作镜像。试样及可编辑副本保存在 `apps/web/studios/bead-bus2/passengers/experiments/dome-<摘要>/`，普通构建只核验当前配方的已有结果。游戏保持已交付图集，正式换模仍需成册导出，在游戏端完成上架验收。

## 身体造型对照

首次运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers --bodies`，打开[手臂近景](http://127.0.0.1:5400/studios/bead-bus2/passengers/bodies.html)。需要本机 Docker 已缓存展臂默认款收据中的制作镜像和原始 `passenger-swing/final/default/source.blend`。普通构建只核对并复用结果。未生成时页面显示操作提示。

- A 保留旧册 `passengers.swing` 的展臂款。B 用 Blender Skin 从中心线和半径生成表面。C 沿肩、肘、腕逐圈连接四边面，已用作两款的身体母版。两种造型均由 [bodies.py](bodies.py) 在本项目中独立生成。B 借鉴 [Dancing Chibi Figures](https://github.com/sprited-ai/dancing-chibi-figures/blob/54c82d24100196785b1c02792c764e6f469b42a4/generator/blender_rig.py#L103-L132) 的建模方法。没有导入外部人物、参数或脚本。
- 三款复用同一个头、16 根骨骼及全部动作。B、C 重建身体表面，按原规则重新算权重。肩髋、拳套和鞋的形状会有差异。先看[未变形网格](http://127.0.0.1:5400/studios/bead-bus2/passengers/bodies.html?bodyView=rest)，再对比站姿与商店冲刺。只有变形后才出现的折痕，需要进一步检查权重。线框来自 GLB 导出后的三角面。
- 生成时检查候选身体的闭合性，并对原始网格和全部 27 帧检查无共用顶点的面是否相交。`pnpm --filter @erp4/game-bead-bus2 studio:check` 另从 GLB 读取未变形顶点，沿 A 的三个旧接点测量手臂厚度。每处与前后各 0.028 个头宽的两点均值比较，输出相对偏差。这个数只反映接点附近的起伏，仍需旋转观察肩根、肘窝与拳套。
- [八帧跑步](http://127.0.0.1:5400/studios/bead-bus2/passengers/bodies.html?bodyView=run&bodyPlay=1)上方是可旋转的整身模型，下方是同帧的分层烘焙图。下方使用固定机位和关卡染色，检查摆臂、迈步与遮挡。各列底部提供商店图、图集和 Blender 原件副本。
- 只在 `apps/web/studios/bead-bus2/passengers/experiments/bodies/` 保存一组。B、C 的 Blender 文件内另存了名为 `ControlCage` 的网格数据块，分别保留细分前的骨架线和四边面。编辑请先另存，重新生成发现原件副本被修改会报错。要撤下整组，移出此目录再运行普通构建。不会修改皮肤母版、正式交付或游戏资源。

## 基础白模与皮肤副本

工作台默认款直接使用无装饰母版，第二款圆耳小猫只在头顶后半部加耳朵。生成后首页先开默认款，顶部可以切换两款和并排查看。「游戏内默认款」与「游戏内圆耳小猫」读取已发布的 `passengers.rings`。「正式与候选」比较游戏内默认款与当前母版。

两款白模共用一套骨架。关卡动作优先保证缩小后仍能看清手脚。[站姿](http://127.0.0.1:5400/studios/bead-bus2/passengers/model.html?version=pair&head=85&yaw=0) 双手略伸出头侧，双鞋之间留缝。[跑步慢放](http://127.0.0.1:5400/studios/bead-bus2/passengers/motion.html?version=candidate&pose=run&play=1&speed=0.5&head=57&yaw=0) 从肩和髋带动整肢，手臂外展，同侧手脚反向摆动。肘膝保持自然弧度，手腕和脚踝不单独转动。调整动作时先看整身俯视和[头身分层慢放](http://127.0.0.1:5400/studios/bead-bus2/passengers/camera.html?version=candidate&mode=split&head=85&body=68&offset=0.46&pose=run&surface=clay&play=1&speed=0.5)，再用[关卡图集](http://127.0.0.1:5400/studios/bead-bus2/passengers/level.html?version=candidate&levelSpeed=0.25&levelPlay=1) 检查密排缺口和八帧步态。图集采用头身分层取景，整身正上方观察时方块头仍会挡住脚。

[腾空冲刺](http://127.0.0.1:5400/studios/bead-bus2/passengers/model.html?version=pair&pose=sprint&head=0&yaw=-65) 使用母版中单独保存的第 26 帧，保留屈肘和屈膝。造型、动作和材质页都能选择，点「腾空冲刺」会对齐展图角度。关卡不播放这帧。

运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers --clay=kitten` 从本机 `passenger-rings/final/` 复制已验收的 C 版母版和圆耳款，核对制作收据、原件及烘焙图的摘要。日常运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers` 复用本地副本。更改耳朵配置或制作脚本后重新执行带 `--clay` 的命令，工作台用已缓存的制作镜像从同一母版派生皮肤，只重烘派生款。身体方案试验仍在 [bodies.py](bodies.py) 维护，只有正式换册才会改变皮肤母版。

- [自然站姿与换皮对照](http://127.0.0.1:5400/studios/bead-bus2/passengers/model.html?version=pair&head=0&yaw=0) 可以转到侧面，再进入动作页逐帧检查。用[关卡对比](http://127.0.0.1:5400/studios/bead-bus2/passengers/level.html?version=both)判断与正式版的区别。比例页使用历史模型。
- [验收页](http://127.0.0.1:5400/studios/bead-bus2/passengers/delivery.html?version=pair) 可以下载两份可编辑的 Blender 副本。母版位于 `apps/web/studios/bead-bus2/passengers/experiments/default/source.blend`，派生款位于同目录的 `variant/source.blend`。第 0 帧为站姿，1 至 24 帧为跑步，第 25 帧闭环。第 26 帧为单独的展图姿势，仅用于模型展示与商店烘焙，关卡仍从原来的跑步循环取八帧。派生款中两耳是单独物件，随 Head 骨骼运动。只有导出 GLB 时才合入头部网格。
- 新做耳朵款时，复制 [kitten.json](skins/kitten.json) 为 `skins/fox.json`，修改名称和耳朵尺寸，运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers --clay=fox` 和 `pnpm --filter @erp4/game-bead-bus2 studio:check`。以头宽为 1，spacing 控制双耳中心间距，forward 负值朝后，保持整只耳朵在头顶后半部，tilt 正值向外。检查两耳接住头顶、跑步不漂移、关卡九帧外轮廓不变。关卡中央保留识色面，小耳朵主要在商店斜角可见。
- 其他造型可将下载的母版另存到构建目录之外，用 Blender 独立编辑。当前脚本仅自动派生耳朵，不会读回手改副本。只维护一个活动皮肤和一份母版。换款前另存要保留的结果。已有其他候选或生成的源文件被手改时，先移出整个 `experiments/default/` 再试制。清空 build 后可按配置重建。

## 历史默认款比例试形

比例页的头部网格和骨架调整固定使用 `passengers.stride`。当前游戏的两款造型请在造型、取景和关卡页查看。

普通构建即可打开[比例页](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareView=overhead)。先看上方模型的正面、侧面、商店斜角和俯视，再看下方站姿下沿、密排缺口和小图。下方按一格 9 个 CSS 像素模拟小尺寸，始终保留头部。暂停后可复制当前帧的链接，关闭上方头部检查摆臂和鞋尖。

打开[头型调节](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareGroup=shape)，三列同步看正面、侧面和关卡俯视。默认用原头型与原站姿。「45° 斜面」只切换第一列，「微调站姿」沿用手脚微调组第三列。先固定姿态，交替点「原头型」和「建议比例」，再拖动单个滑杆。复制链接可复现四个数值和两个开关。

- 尺寸以原头宽为 1。头宽、前后深度沿中心对称调节，头高只改变头顶。前后位置为头部中心相对身体原点的绝对坐标，正值向前。倒角、头底和身体保持不变。
- 观察鞋尖和手臂露出量时，先试前后深度和位置。下方密排复用第三列实时画面，格距固定，右侧每格 9 个 CSS 像素。调窄后注意拼画是否漏底。这里只试站立，不改变其他分组、正式模型与烘焙图。

其余对照组可切换统一视角。

1. **站姿**。三列共用历史模型。只收脚时让腿后收、两脚靠拢、鞋尖回正，第三列再调整肩部。站姿修改不进入[八帧跑步](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareView=run&comparePlay=1)。同色连在一起的区域可能包含鞋和腿，不能直接当作腹部长度。
2. **[手脚微调](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareGroup=balance&compareView=overhead)**。固定头深 0.84 和分层取景，从「收脚与展臂」开始，第二列屈膝后收整只鞋并保持鞋底朝向，第三列再调肩肘。切侧面检查鞋型，切俯视看手脚和密排缺口。三列共用原跑姿。
3. **[头部深度](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareGroup=depth&compareView=side)**。固定「站姿」组第三列的姿势，以头宽为单位，沿前后方向移动倒角。头部中心、高度与宽度不动。
4. **[镜头](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareGroup=camera&compareView=overhead)**。任选同一头深，对比两种整身正交视角与历史模型的分层取景。整身镜头跟随模型动作，分层沿用烘焙镜头各自的中心、像素比例和固定站姿头部。只有俯视站姿和跑姿随镜头组切换。
5. **显示比例**。下方的关卡比例复用游戏宽高公式。等比显示保留试算图的宽高比，格距不动，可分辨纵向压缩和行间遮挡的影响。

前四组均由 [study.js](study.js) 和 [scene.js](scene.js) 读取本机默认款 GLB 试算。为观察头部下沿，保留额外的透明边与完整投影，不套用正式烘焙对第 44 行及之后的裁切。试算用白模灯光，不能替代正式灰度图、着色与 Cocos 验收。

### 回看旧版比例

需要上一轮的圆肚与短腿白模时，运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers --proportions` 后打开[旧版比例](http://127.0.0.1:5400/studios/bead-bus2/passengers/compare.html?compareGroup=body)。需要本机 Docker 已缓存 `passenger-stride/final/default/receipt.json` 指定的制作镜像。A 读取历史默认款，B、C 用 [proportions.py](proportions.py) 在断网容器中重塑身体并重新蒙皮，导出模型后重读烘焙。旧组上方俯视使用整身镜头，下方固定显示分层烘焙图。

旧组只占用 `apps/web/studios/bead-bus2/passengers/experiments/proportions/`。普通构建校验并复用本机结果，脚本或来源变化时需重新试形。移出此目录后普通构建保留头型调节、站姿、手脚微调、头部深度与镜头。

## 数据来源与更新

- 构建从 `var/blender-review/` 读取 `passenger-rings` 的发布收据、原件与烘焙文件，历史对照依赖 `passenger-stride` 与 `passenger-swing`。也可用 `PASSENGER_BAKES` 指向包含这些目录的绝对路径。收据和原件不入库，摘要不符时停止构建。
- 四幅画作只保留图案样本。材质与取景按参考快照试算，最终以游戏端验收为准。可选的实机验收图放在输出目录的 `captures/<模型摘要前12位>/`。本地实验副本保存在 `experiments/`，不要用清空输出目录的方式更新。
- 改动后运行 `pnpm --filter @erp4/game-bead-bus2 studio:passengers` 和 `pnpm --filter @erp4/game-bead-bus2 studio:check`。Playwright 检查页面和窄屏交互。审阅通过后仍须在 ERP4 正式登记、成册和导出。
