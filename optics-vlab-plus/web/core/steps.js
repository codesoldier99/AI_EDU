// 26 步交互的定义与确定性评分（与申报书 3-6 评分表逐条一致：三幕 30 / 45 / 25 分）。
// 评分只看学生的操作记录 rec，不看大模型说了什么。
// 每步：id、幕、标题、任务、三级离线提示（追问 → 提示 → 示例）、满分、时长、维度、评分函数。

const has = (v) => v !== undefined && v !== null;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

export const ACTS = [
  { key: 'measure', name: '第一幕 · 测', sub: '三维形貌测量：颜色即高度' },
  { key: 'judge', name: '第二幕 · 判', sub: '瑕疵智能检测：AI 判不了就交给人' },
  { key: 'sign', name: '第三幕 · 签', sub: '验收与签发：用数据为结论签字' },
];

export const STEPS = [
  // ---------- 第一幕 · 测（30 分）----------
  { id: 1, act: 0, title: '转动棱镜，观察白光色散', points: 2, minutes: 5, dim: 'theory',
    task: '拖动"入射角"滑块，至少尝试 3 个不同角度，读出偏向角与色散角，找到偏向角最小的位置。',
    hints: ['偏向角随入射角怎样变化？是一直变大，还是先减后增？', '当光线在棱镜内部平行于底边时，偏向角最小。', '对 60° N-SF11 棱镜，最小偏向角出现在入射角 60° 附近。'],
    score: (r) => 2 * clamp01((r.s1?.angles?.length || 0) / 3) },
  { id: 2, act: 0, title: '切换玻璃，比较色散能力', points: 2, minutes: 5, dim: 'theory',
    task: '至少切换 2 种玻璃，比较色散角与阿贝数，回答：哪种玻璃最适合做色散物镜？',
    hints: ['色散物镜需要不同颜色"分得开"还是"聚在一起"？', '阿贝数越小，色散越强。', '四种玻璃中阿贝数最小的是 N-SF11（约 25.7）。'],
    score: (r) => ((r.s2?.glasses?.length || 0) >= 2 ? 1 : 0) + (r.s2?.answer === 'N-SF11' ? 1 : 0) },
  { id: 3, act: 0, title: '开启色散物镜，观察彩虹焦面', points: 3, minutes: 8, dim: 'theory',
    task: '切换到"色散共聚焦测头"，观察不同颜色在不同深度聚焦形成的彩虹焦面叠层，读出测头的轴向量程。',
    hints: ['蓝光和红光谁的焦距更短？', '折射率越大，焦距越短：蓝光聚焦在更靠近物镜（更高）的位置。', '量程 = 400 nm 焦面与 700 nm 焦面之间的距离，读数在仪表上。'],
    score: (r) => (r.s3?.viewed ? 1 : 0) + (r.s3?.rangeAnswered ? 2 : 0) },
  { id: 4, act: 0, title: '升降样品，观察峰值波长移动', points: 3, minutes: 8, dim: 'theory',
    task: '在量程内至少 3 个高度读取回光光谱峰值。回答：样品升高时，峰值向哪个方向移动？',
    hints: ['哪种颜色的焦面恰好落在样品表面，哪种颜色就最亮。', '样品升高 → 表面靠近物镜 → 焦距更短的颜色被选中。', '升高 → 峰值向蓝（短波）移动。'],
    score: (r) => ((r.s4?.moves || 0) >= 3 ? 1 : 0) + (r.s4?.answer === 'blue' ? 2 : 0) },
  { id: 5, act: 0, title: '调节针孔，权衡分辨与信号', points: 3, minutes: 10, dim: 'theory',
    task: '把针孔从小调到大，观察光谱峰的半高宽与信噪比，选定一个兼顾两者的针孔用于后续测量。',
    hints: ['针孔挡掉的是哪部分光？', '针孔越小，离焦光挡得越干净，峰越窄，但进光也越少、噪声越显眼。', '0.4–1.0 AU（艾里单位）之间通常兼顾分辨与信号。'],
    score: (r) => { const p = r.s5?.chosen; if (!has(p)) return 0; const off = p < 0.4 ? Math.ceil((0.4 - p) / 0.2 - 1e-9) : p > 1.0 ? Math.ceil((p - 1.0) / 0.2 - 1e-9) : 0; return Math.max(0, 3 - off); } },
  { id: 6, act: 0, title: '选择物镜 NA，核算横向分辨率', points: 3, minutes: 8, dim: 'theory',
    task: '在 405 nm 照明下选择物镜数值孔径 NA，自己计算横向分辨率 d = 0.44λ/NA 并填写，判断能否达到 0.2 µm（结题指标 1-2）。',
    hints: ['d 与 NA 是正比还是反比？', 'd = 0.44 × 0.405 / NA（单位 µm），要求 d < 0.2。', 'NA 需 ≥ 0.9，例如 NA 0.95 → d ≈ 0.188 µm。'],
    score: (r) => { const s = r.s6; if (!s) return 0; return (s.calcOk ? 1.5 : 0) + (s.verdictOk ? 1.5 : 0); } },
  { id: 7, act: 0, title: '放置标准台阶片', points: 2, minutes: 4, dim: 'engineering',
    task: '从样品库选择"标准台阶片"放上样品台，并让它处于测头量程之内。台阶高度由计量证书给出，实验中隐藏，待你测出。',
    hints: ['标定为什么要用已知量的样品？', '标准件是"尺子"：位移台的位置由光栅尺精确给出，用它把颜色换算成高度。', '选择"标准台阶片 SHS-50"，点"放置"。'],
    score: (r) => (r.s7?.placed ? 2 : 0) },
  { id: 8, act: 0, title: '主动学习选点标定', points: 5, minutes: 20, dim: 'ai',
    task: '在 6 次测量预算内选择台面高度进行测量。蓝色带是标定曲线的不确定度；AI 会推荐"最不确定"的高度，你可以采纳或拒绝。目标：预算用尽时平均高度不确定度 ≤ 0.05 µm。',
    hints: ['只测量程中间几个点，两端会怎样？', '不确定度带最宽的地方，就是最值得测的地方——AI 推荐的正是那里。', '先测两端，再按 AI 推荐补点，通常 5–6 个点即可。'],
    score: (r) => { const u = r.s8?.meanUnc; if (!has(u)) return 0; return Math.max(0, 5 - Math.ceil(Math.max(0, u - 0.05) / 0.05 - 1e-9)); } },
  { id: 9, act: 0, title: '拟合并解读 λ–z 标定曲线', points: 3, minutes: 10, dim: 'engineering',
    task: '查看拟合出的标定曲线与设计曲线的差别、以及不确定度带。回答：不确定度带在哪里最宽？',
    hints: ['设计曲线和真机曲线为什么不重合？', '真机焦距有制造公差、装调有零点偏移，所以出厂必须标定。数据稀疏处最不确定。', '看蓝色带：没有测量点的地方最宽——可能是两端外推区，也可能是测点之间的大空隙。'],
    score: (r) => (r.s9?.fitted ? 1 : 0) + (r.s9?.answerOk ? 2 : 0) },
  { id: 10, act: 0, title: '反测台阶高度，评估示值误差', points: 4, minutes: 12, dim: 'engineering',
    task: '分别测量台阶上、下表面，用你的标定曲线换算高度，自己计算台阶高度并填写，系统将与证书值比较示值误差。',
    hints: ['台阶高度 = 上表面高度 − 下表面高度。', '两次读数各有误差，相减时零点偏移会抵消，斜率误差不会。', '示值误差 ≤ 0.1 µm 为合格。'],
    score: (r) => { const s = r.s10; if (!s) return 0; return (s.calcOk ? 2 : 0) + (Math.abs(s.errUm) <= 0.1 ? 2 : 0); } },

  // ---------- 第二幕 · 判（45 分）----------
  { id: 11, act: 1, title: '144 孔托盘上料', points: 3, minutes: 6, dim: 'engineering',
    task: '把楔角片装入 144 孔托盘，选择工件朝向，并启用"位姿置信门"（位姿偏差超限的孔自动复检）。',
    hints: ['检测哪个面，哪个面就要朝向物镜。', '本工序检测楔面的表面瑕疵；零件在孔里会歪，歪了测高就有偏差。', '选择"楔面朝上"，勾选位姿置信门。'],
    score: (r) => (r.s11?.loaded ? 1 : 0) + (r.s11?.orient === 'up' ? 1 : 0) + (r.s11?.poseGate ? 1 : 0) },
  { id: 12, act: 1, title: '规划扫描路径与速度', points: 3, minutes: 8, dim: 'engineering',
    task: '选择扫描路径（逐行 / 蛇形）与速度，使整盘节拍满足产线要求（≤ 120 s / 盘），且不因振动丢帧。',
    hints: ['回程空走浪费多少时间？速度太快会怎样？', '蛇形路径省去每行回程；超过 30 mm/s 平台振动会让图像拖影。', '蛇形 + 20 mm/s。'],
    score: (r) => (r.s12?.path === 'snake' ? 1 : 0) + (r.s12?.speed >= 10 && r.s12?.speed <= 30 ? 1 : 0) + (r.s12?.taktOk ? 1 : 0) },
  { id: 13, act: 1, title: '选择触发方式', points: 4, minutes: 10, dim: 'engineering',
    task: '分别用"软件触发"与"硬件位置触发（FPGA PSO）"试拍，对比图像，选择产线应采用的方式。',
    hints: ['软件发出拍照命令到相机真正曝光，中间隔了多少不确定时间？', '软件触发抖动 10–50 ms，台子在动，位置就错了；FPGA 按编码器位置触发，抖动 < 10 µs。', '选择"硬件位置触发"。'],
    score: (r) => (r.s13?.compared ? 1 : 0) + (r.s13?.mode === 'hw' ? 3 : 0) },
  { id: 14, act: 1, title: '执行扫描，获取暗场图像', points: 3, minutes: 8, dim: 'engineering',
    task: '启动扫描，等待 144 孔全部成像。观察暗场图像：瑕疵为什么是亮的？',
    hints: ['暗场照明下，光从哪个方向来？', '光滑表面把光镜面反射出视场；瑕疵把光散射进物镜，所以发亮。', '点击"开始扫描"。'],
    score: (r) => (r.s14?.done ? 3 : 0) },
  { id: 15, act: 1, title: '定位孔径，绘制判级分区', points: 4, minutes: 10, dim: 'engineering',
    task: '拟合有效孔径圆，绘制 Φ0.9 / Φ1.4 / Φ2.2 三个分区。回答：孔径外的工装盘纹理该怎么处理？',
    hints: ['孔径外的亮纹来自哪里？', '圆外是 SUS304 工装盘，它的拉丝纹和反光是最大的过杀来源。', '圆外一律屏蔽，不参与判定。'],
    score: (r) => (r.s15?.fitted ? 1 : 0) + (r.s15?.zones ? 1 : 0) + (r.s15?.answer === 'mask' ? 2 : 0) },
  { id: 16, act: 1, title: '设置缺陷分割阈值', points: 4, minutes: 10, dim: 'engineering',
    task: '调节顶帽变换后的分割阈值，观察检出亮点数量的变化。阈值太高会漏、太低会把噪声当缺陷。',
    hints: ['最小要检出多大的点子？（A 区 10 µm）', '在 5.5 µm/像素下，10 µm 的点子只占约 2 个像素，亮度很弱。宁可多报，交给后面的 AI 甄别。', '阈值取 0.03–0.06 之间较合适。'],
    score: (r) => { const t = r.s16?.threshold; if (!has(t)) return 0; return t >= 0.025 && t <= 0.065 ? 4 : t <= 0.09 ? 2 : 1; } },
  { id: 17, act: 1, title: '标注训练样本：真缺陷还是伪缺陷', points: 5, minutes: 15, dim: 'ai',
    task: '逐个查看检出的亮点，标注它是真缺陷（麻点、划痕、崩边、溅射）还是伪缺陷（灰尘、水渍）。至少标注 24 个；可点"测高"借助第一幕的测头。',
    hints: ['灰尘和麻点在暗场里看起来哪里不同？', '灰尘离焦发虚、形状不规则、浮在表面之上；麻点小而锐利、凹在表面之下。', '测高为正（高出表面数微米）多半是灰尘；为负是真缺陷；水渍是淡淡的环。'],
    score: (r) => { const n = r.s17?.n || 0, acc = r.s17?.acc || 0; if (n < 24) return 2.5 * (n / 24); return Math.max(0, 5 - Math.ceil(Math.max(0, 0.95 - acc) / 0.05 - 1e-9)); } },
  { id: 18, act: 1, title: '训练 AI 甄别模型', points: 6, minutes: 15, dim: 'ai',
    task: '设置学习率与正则化强度，用你的标注训练逻辑回归模型，观察损失曲线与特征权重。模型只回答"是不是缺陷"，"合不合格"由企业规范判定。',
    hints: ['学习率太大会怎样？太小呢？', '损失振荡说明学习率过大，下降太慢说明过小；看看哪个特征权重最大，它说明了什么物理？', '学习率 0.3–1.0、正则 0.001–0.05 通常可以。'],
    score: (r) => { const a = r.s18?.valAcc; if (!has(a)) return 0; return Math.max(0, Math.min(6, 1 + (5 * (a - 0.6)) / 0.3)); } },
  { id: 19, act: 1, title: '分析误判原因', points: 4, minutes: 10, dim: 'ai',
    task: '在整盘 144 件上运行"模型 + 规范"，查看工件级混淆矩阵；点开一件漏检（NG 判成 OK），指出它的主要缺陷类别与所在分区。',
    hints: ['漏检和过杀，哪个代价更大？', '漏检的件会流到客户手里；过杀只是多报废一件。', '点混淆矩阵中"漏检"格子，对照判级依据找出被漏掉的那条。'],
    score: (r) => (r.s19?.viewedMatrix ? 1 : 0) + (r.s19?.causeOk ? 3 : r.s19?.inspectedMiss ? 1 : 0) },
  { id: 20, act: 1, title: '设定弃权阈值：AI 判不了就交给人', points: 5, minutes: 10, dim: 'ai',
    task: '拖动弃权阈值，观察"弃权—代价"曲线：复核率、漏检、过杀、总代价如何变化。把工作点定在总代价最低处附近（偏差 ≤10%），且复核率 ≤30%（否则达不到 5 倍人工效率）。',
    hints: ['完全不弃权和全部交人，各自代价是多少？', '可信度 = 置信度 − 集成分歧 − 物理矛盾 − 临界尺寸。与测高矛盾、压线、形状判不清的判断最该交给人。144 件里漏检是小概率事件，所以"压线放行"按期望漏检计价。', '在曲线最低点附近、复核率 ≤30% 处落点。'],
    score: (r) => { const s = r.s20; if (!s) return 0; const gap = (s.cost - s.minCost) / Math.max(1, s.minCost); const v = Math.max(0, 5 - Math.ceil(Math.max(0, gap - 0.1) / 0.1 - 1e-9)); return s.reviewRate <= 0.3 ? v : Math.min(v, 2); } },
  { id: 21, act: 1, title: '人工复核并签名', points: 4, minutes: 10, dim: 'quality',
    task: '对 AI 交出来的样本逐件人工判级（OK / NG），写明依据并签名。你的签名就是你的责任。',
    hints: ['先找分区，再量尺寸，再查规范表。', '注意 B 区 10–50 µm 的点子超过 5 个也判 NG；崩边看深度和宽度两项。', '依据写清"哪个区、什么缺陷、多大、对应哪条规范"。'],
    score: (r) => { const s = r.s21; if (!s || !s.n) return 0; return (3 * s.correct) / s.n + (s.signed ? 1 : 0); } },

  // ---------- 第三幕 · 签（25 分）----------
  { id: 22, act: 2, title: '工况漂移来袭', points: 4, minutes: 10, dim: 'quality',
    task: '产线运行中出现了工况变化（由"故障导演"根据你前两幕的薄弱环节选择）。在系统提示原因之前，指出哪个指标先变坏了。',
    hints: ['对比漂移前后：漏检、过杀、伪缺陷数量，哪个变化最大？', '漏检上升 → 信号变弱；过杀上升 → 背景变亮或图像发糊；伪缺陷变多 → 来料变了。', '看对比表中变化最大的那一项。'],
    score: (r) => (r.s22?.observed ? 1 : 0) + (r.s22?.indicatorOk ? 3 : 0) },
  { id: 23, act: 2, title: '诊断并处置漂移', points: 6, minutes: 18, dim: 'quality',
    task: '判断漂移原因，选择处置措施（参考面再归零 / 清洁镜头 / 补标重训 / 仅调阈值），处置后重新测试。',
    hints: ['先看参考面：它的亮度变了吗？图像清晰度呢？', '参考面变暗 → 光源老化 → 再归零；图像发糊、背景发亮 → 镜头污染 → 清洁；伪缺陷增多 → 新批次 → 用复核员确认的样本补标重训。', '对症处置后，漏检与过杀应回到漂移前水平。'],
    score: (r) => (r.s23?.correctRemedy ? 3 : 0) + (r.s23?.recovered ? 3 : 0) },
  { id: 24, act: 2, title: '按第三方口径盲测统计', points: 5, minutes: 15, dim: 'quality',
    task: '在盲测集（NG 299 件、OK 120 件，金标准判定）上运行你的完整方案，统计敏感性、特异性及 Clopper–Pearson 单侧 95% 下限。回答：验收看的是比例本身还是下限？',
    hints: ['为什么要算置信下限，而不是直接看比例？', '样本有限，比例本身有波动；下限才是"有 95% 把握不低于"的值。', '看下限。299 件 NG 全部检出时，下限恰为 0.05^(1/299) ≈ 0.990——漏一件就不达标。'],
    score: (r) => (r.s24?.done ? 3 : 0) + (r.s24?.answer === 'lower' ? 2 : 0) },
  { id: 25, act: 2, title: '作出上岗判定', points: 4, minutes: 8, dim: 'quality',
    task: '对照指标（敏感性下限 ≥99%、特异性下限 ≥90%、生产批次复核率 ≤30%），判定你的方案能否上岗，写出依据。',
    hints: ['三个指标是"且"的关系吗？', '任何一项不达标都不能签"通过"。', '如实判定比"通过"更重要：不达标就写明差在哪、下一步怎么改。'],
    score: (r) => (r.s25?.verdictCorrect ? 3 : 0) + (r.s25?.reason ? 1 : 0) },
  { id: 26, act: 2, title: '签发实验报告', points: 6, minutes: 17, dim: 'quality',
    task: '生成实验报告（自动汇总全过程数据与签名），写下不少于 30 字的反思，提交后回传国家虚拟仿真实验教学课程共享平台。',
    hints: ['报告里哪些是你测出来的，哪些是系统给的？', '结论必须能追溯到数据；反思写"如果重来，我会改哪一步"。', '点击"生成报告"，填写反思，再"提交"。'],
    score: (r) => (r.s26?.generated ? 2 : 0) + (r.s26?.submitted ? 2 : 0) + ((r.s26?.reflection || '').length >= 30 ? 2 : 0) },
];

export const DIMENSIONS = {
  theory: '原理理解', engineering: '测量工程', ai: 'AI 素养', quality: '质量担当',
};

export function scoreAll(rec) {
  const per = STEPS.map((s) => {
    const v = Math.max(0, Math.min(s.points, s.score(rec) || 0));
    return { id: s.id, title: s.title, points: s.points, score: Math.round(v * 10) / 10, dim: s.dim };
  });
  const total = Math.round(per.reduce((a, b) => a + b.score, 0) * 10) / 10;
  const dims = {};
  for (const k of Object.keys(DIMENSIONS)) {
    const xs = per.filter((p) => p.dim === k);
    const got = xs.reduce((a, b) => a + b.score, 0), max = xs.reduce((a, b) => a + b.points, 0);
    dims[k] = { name: DIMENSIONS[k], got: Math.round(got * 10) / 10, max, ratio: max ? got / max : 0 };
  }
  return { total, per, dims };
}

// 故障导演：按前两幕的薄弱维度选择漂移（确定性规则，不交给模型）
export function chooseDrift(rec) {
  const { dims } = scoreAll(rec);
  const theoryEng = (dims.theory.ratio + dims.engineering.ratio) / 2;
  if (theoryEng < 0.7) return 'lens';       // 光学/测量薄弱 → 镜头污染（考光学诊断）
  if (dims.ai.ratio < 0.75) return 'batch'; // AI 薄弱 → 新批次来料（考数据与重训）
  return 'aging';                           // 都不错 → 光源老化（考参考面再归零）
}

export const DRIFTS = {
  aging: { name: '光源老化', render: { gain: 0.55 }, remedy: 'rezero', indicator: 'escape', refBrightness: 0.55, desc: 'LED 亮度衰减，暗场散射信号整体变弱' },
  lens: { name: '镜头污染', render: { blur: 1, haze: 0.8 }, remedy: 'clean', indicator: 'overkill', refBrightness: 0.97, desc: '物镜表面附着油污，图像发虚、背景变亮' },
  batch: { name: '新批次来料', render: {}, batch: 'new', remedy: 'retrain', indicator: 'pseudo', refBrightness: 1.0, desc: '新批次清洗工艺变化，灰尘与水渍明显增多' },
};
export const REMEDIES = {
  rezero: '参考面再归零（增益校正）', clean: '清洁镜头', retrain: '用复核样本补标并重训', threshold: '仅调整分割阈值',
};
export const INDICATORS = { escape: '漏检升高', overkill: '过杀升高', pseudo: '伪缺陷候选激增' };
