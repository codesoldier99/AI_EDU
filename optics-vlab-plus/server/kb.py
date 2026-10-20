"""离线知识库：没有大模型密钥、或模型调用失败时，AI 问答仍能讲解、出图、给学习资源。

每个主题：关键词、讲解（Markdown）、示意图 SVG（部分带 SMIL 动画，浏览器 <img> 即可播放）、学习资源。
学习资源一律给**搜索入口或百科词条**，不让模型编造具体网址——编出来的链接打不开，比没有更糟。
"""
from urllib.parse import quote

BG = '<rect width="640" height="360" fill="#0a0e17"/>'
FONT = 'font-family="PingFang SC,Microsoft YaHei,Noto Sans CJK SC,sans-serif"'


def _svg(body, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" {FONT}>{BG}'
            f'<text x="20" y="30" fill="#5eead4" font-size="18" font-weight="600">{title}</text>{body}</svg>')


def _rainbow_rays(x0, y0, x1s, y1, extra=""):
    cols = ["#7c3aed", "#2563eb", "#10b981", "#facc15", "#f97316", "#ef4444"]
    return "".join(f'<line x1="{x0}" y1="{y0}" x2="{x}" y2="{y1}" stroke="{c}" stroke-width="2.4" {extra}/>' for x, c in zip(x1s, cols))


SVG = {}

# 1. 棱镜色散
SVG["dispersion"] = _svg(
    '<polygon points="300,90 380,250 220,250" fill="#38bdf8" fill-opacity=".15" stroke="#7dd3fc" stroke-width="2"/>'
    '<line x1="60" y1="200" x2="262" y2="175" stroke="#fff" stroke-width="3"/>'
    '<text x="60" y="190" fill="#e6ecf5" font-size="13">白光</text>'
    + "".join(f'<line x1="262" y1="175" x2="340" y2="{180 + i * 6}" stroke="{c}" stroke-width="2"/>'
              f'<line x1="340" y1="{180 + i * 6}" x2="600" y2="{190 + i * 26}" stroke="{c}" stroke-width="2.4"/>'
              for i, c in enumerate(["#ef4444", "#f97316", "#facc15", "#10b981", "#2563eb", "#7c3aed"]))
    + '<text x="430" y="340" fill="#9aa8bd" font-size="13">折射率随波长变化 n(λ)：紫光偏折最多，红光最少</text>'
    '<text x="20" y="60" fill="#9aa8bd" font-size="13">阿贝数 V 越小 → 色散越强（N-SF11 ≈ 25.7，N-BK7 ≈ 64.2）</text>', "棱镜色散：一束白光分成彩虹")

# 2. 色散共聚焦（动画：样品上下移动，被选中的颜色随之变化）
SVG["confocal"] = _svg(
    '<rect x="250" y="60" width="140" height="24" rx="4" fill="#1e293b" stroke="#7dd3fc"/><text x="275" y="77" fill="#e6ecf5" font-size="12">色散物镜</text>'
    + _rainbow_rays(320, 84, [300, 296, 292, 288, 284, 280], 160) + _rainbow_rays(320, 84, [340, 344, 348, 352, 356, 360], 160)
    + "".join(f'<circle cx="320" cy="{150 + i * 22}" r="4" fill="{c}"/><text x="400" y="{154 + i * 22}" fill="{c}" font-size="12">{n} nm 焦面</text>'
              for i, (c, n) in enumerate([("#7c3aed", 400), ("#2563eb", 460), ("#10b981", 520), ("#facc15", 580), ("#f97316", 640), ("#ef4444", 700)]))
    + '<g><rect x="200" y="0" width="240" height="10" fill="#64748b"><animate attributeName="y" values="150;260;150" dur="6s" repeatCount="indefinite"/></rect>'
    '<text x="120" y="0" fill="#9aa8bd" font-size="12">样品表面<animate attributeName="y" values="159;269;159" dur="6s" repeatCount="indefinite"/></text></g>'
    '<rect x="470" y="300" width="150" height="16" rx="3" fill="url(#spec)"/>'
    '<defs><linearGradient id="spec"><stop offset="0" stop-color="#7c3aed"/><stop offset=".2" stop-color="#2563eb"/><stop offset=".4" stop-color="#10b981"/><stop offset=".6" stop-color="#facc15"/><stop offset=".8" stop-color="#f97316"/><stop offset="1" stop-color="#ef4444"/></linearGradient></defs>'
    '<line x1="470" y1="296" x2="470" y2="320" stroke="#fff" stroke-width="3"><animate attributeName="x1" values="470;620;470" dur="6s" repeatCount="indefinite"/><animate attributeName="x2" values="470;620;470" dur="6s" repeatCount="indefinite"/></line>'
    '<text x="470" y="340" fill="#9aa8bd" font-size="12">光谱峰值 → 读出高度</text>'
    '<text x="20" y="340" fill="#9aa8bd" font-size="13">哪种颜色恰好聚焦在表面，哪种颜色就最亮：颜色即高度</text>', "色散共聚焦：颜色即高度（动画）")

# 3. 针孔
SVG["pinhole"] = _svg(
    '<line x1="80" y1="180" x2="560" y2="180" stroke="#263247"/>'
    '<polygon points="120,120 320,180 120,240" fill="#10b981" fill-opacity=".35"/>'
    '<polygon points="120,140 360,180 120,220" fill="#f97316" fill-opacity=".25"/>'
    '<rect x="318" y="188" width="6" height="72" fill="#e6ecf5"><animate attributeName="y" values="188;210;188" dur="4s" repeatCount="indefinite"/></rect>'
    '<rect x="318" y="100" width="6" height="72" fill="#e6ecf5"><animate attributeName="height" values="72;50;72" dur="4s" repeatCount="indefinite"/></rect>'
    '<text x="300" y="90" fill="#e6ecf5" font-size="13">针孔（大小在变）</text>'
    '<text x="80" y="290" fill="#10b981" font-size="13">绿：焦点在针孔上的光 → 全部通过</text>'
    '<text x="80" y="312" fill="#f97316" font-size="13">橙：离焦光 → 大部分被挡住</text>'
    '<text x="80" y="340" fill="#9aa8bd" font-size="13">针孔越小：峰越窄（分辨好），进光越少（噪声大）。0.4–1.0 AU 常是折中</text>', "共聚焦针孔：挡掉离焦光（动画）")

# 4. 数值孔径与分辨率（动画：光锥角变化，艾里斑跟着变）
SVG["na"] = _svg(
    '<rect x="220" y="60" width="120" height="30" rx="6" fill="#1e293b" stroke="#7dd3fc"/><text x="252" y="80" fill="#e6ecf5" font-size="12">物镜</text>'
    '<polygon points="280,250 230,90 330,90" fill="#38bdf8" fill-opacity=".22" stroke="#38bdf8"><animate attributeName="points" values="280,250 260,90 300,90;280,250 222,90 338,90;280,250 260,90 300,90" dur="6s" repeatCount="indefinite"/></polygon>'
    '<line x1="180" y1="250" x2="380" y2="250" stroke="#64748b" stroke-width="3"/>'
    '<text x="200" y="280" fill="#9aa8bd" font-size="12">NA = n·sinθ（θ 为半锥角）</text>'
    '<circle cx="500" cy="170" r="40" fill="#facc15" fill-opacity=".25"><animate attributeName="r" values="44;14;44" dur="6s" repeatCount="indefinite"/></circle>'
    '<circle cx="500" cy="170" r="16" fill="#facc15"><animate attributeName="r" values="18;6;18" dur="6s" repeatCount="indefinite"/></circle>'
    '<text x="440" y="250" fill="#facc15" font-size="13">艾里斑（点的像）</text>'
    '<text x="20" y="320" fill="#e6ecf5" font-size="14">分辨率 r = 0.61λ/NA：光锥越大（NA 越大），点越小，能分开更细的缺陷</text>'
    '<text x="20" y="344" fill="#9aa8bd" font-size="13">代价：景深 ≈ λ/NA² 急剧变浅，工作距离变短，视场变小</text>', "数值孔径 NA：锥角越大，点越小（动画）")

# 5. 景深
SVG["dof"] = _svg(
    '<polygon points="120,80 320,180 120,280" fill="#38bdf8" fill-opacity=".18"/><polygon points="520,80 320,180 520,280" fill="#38bdf8" fill-opacity=".18"/>'
    '<rect x="290" y="80" width="60" height="200" fill="#4ade80" fill-opacity=".12" stroke="#4ade80" stroke-dasharray="4 3"/>'
    '<text x="270" y="300" fill="#4ade80" font-size="13">景深范围内都清晰</text>'
    '<circle cx="320" cy="180" r="5" fill="#fbbf24"><animate attributeName="cx" values="240;400;240" dur="5s" repeatCount="indefinite"/><animate attributeName="r" values="14;5;5;5;14" dur="5s" repeatCount="indefinite"/></circle>'
    '<text x="20" y="335" fill="#9aa8bd" font-size="13">DOF ≈ λ/NA² + 像素/NA。10×/0.28 约 8 µm；50×/0.55 只有约 2 µm——浮在表面上的灰尘会糊掉</text>', "景深：离焦多少还算清楚（动画）")

# 6. 暗场 vs 明场（动画：入射角从低到高，越过 NA 后反光进入物镜）
SVG["darkfield"] = _svg(
    '<rect x="270" y="50" width="100" height="26" rx="5" fill="#1e293b" stroke="#7dd3fc"/><text x="300" y="68" fill="#e6ecf5" font-size="12">物镜</text>'
    '<polygon points="320,250 280,76 360,76" fill="#38bdf8" fill-opacity=".12" stroke="#38bdf8" stroke-dasharray="3 3"/>'
    '<text x="372" y="100" fill="#38bdf8" font-size="11">物镜接收锥（NA）</text>'
    '<line x1="120" y1="250" x2="520" y2="250" stroke="#94a3b8" stroke-width="3"/>'
    '<line x1="60" y1="140" x2="250" y2="250" stroke="#fbbf24" stroke-width="2.5"/><line x1="250" y1="250" x2="440" y2="140" stroke="#fbbf24" stroke-width="2.5" stroke-dasharray="6 4"/>'
    '<text x="40" y="130" fill="#fbbf24" font-size="12">低角度环形光</text><text x="440" y="132" fill="#fbbf24" font-size="12">镜面反射：从旁边溜走</text>'
    '<circle cx="320" cy="250" r="6" fill="#f87171"/>'
    + "".join(f'<line x1="320" y1="250" x2="{x}" y2="{y}" stroke="#f87171" stroke-width="1.5"><animate attributeName="opacity" values="0;1;0" dur="2s" begin="{d}s" repeatCount="indefinite"/></line>'
              for x, y, d in [(300, 90, 0), (320, 86, .3), (340, 90, .6), (290, 120, .9), (350, 120, 1.2)])
    + '<text x="330" y="275" fill="#f87171" font-size="12">缺陷把光散射进物镜 → 发亮</text>'
    '<text x="20" y="310" fill="#e6ecf5" font-size="14">暗场条件：光源入射角的正弦 &gt; 物镜 NA，否则反光直接进镜头、背景变亮</text>'
    '<text x="20" y="336" fill="#9aa8bd" font-size="13">明场（同轴光）正相反：背景亮、缺陷暗；背光只看得到不透光的异物与崩边</text>', "暗场照明：光滑表面黑、缺陷亮（动画）")

# 7. 像素采样 / 奈奎斯特
SVG["sampling"] = _svg(
    "".join(f'<rect x="{80 + i * 40}" y="100" width="38" height="38" fill="#1e293b" stroke="#334155"/>' for i in range(6))
    + "".join(f'<rect x="{380 + i * 20}" y="100" width="18" height="18" fill="#1e293b" stroke="#334155"/>' for i in range(12))
    + "".join(f'<rect x="{380 + i * 20}" y="120" width="18" height="18" fill="#1e293b" stroke="#334155"/>' for i in range(12))
    + '<circle cx="180" cy="119" r="9" fill="#facc15"/><circle cx="200" cy="119" r="9" fill="#facc15"/>'
    '<circle cx="480" cy="119" r="9" fill="#facc15"/><circle cx="500" cy="119" r="9" fill="#facc15"/>'
    '<rect x="160" y="100" width="38" height="38" fill="#facc15" fill-opacity=".6"/><rect x="200" y="100" width="38" height="38" fill="#facc15" fill-opacity=".4"/>'
    '<text x="80" y="180" fill="#f87171" font-size="13">像素太大：两个点落进相邻像素，看成一团</text>'
    '<text x="380" y="180" fill="#4ade80" font-size="13">像素 ≤ 分辨率/2：两点之间有暗像素</text>'
    '<text x="20" y="250" fill="#e6ecf5" font-size="14">物方像素 = 传感器像素 / 放大倍率</text>'
    '<text x="20" y="276" fill="#9aa8bd" font-size="13">奈奎斯特：物方像素 ≤ 光学分辨率的一半，像素才不是瓶颈</text>'
    '<text x="20" y="302" fill="#9aa8bd" font-size="13">例：3.45 µm 像素 + 10× → 0.345 µm；NA 0.28 @525 nm 分辨率 1.14 µm → 满足</text>', "像素采样：相机像素与光学分辨率要匹配")

# 8. 高斯过程主动学习（动画：不确定度带随测点收窄）
SVG["gp"] = _svg(
    '<line x1="60" y1="300" x2="600" y2="300" stroke="#475569"/><line x1="60" y1="60" x2="60" y2="300" stroke="#475569"/>'
    '<path d="M60,270 C200,230 400,140 600,80" stroke="#5eead4" stroke-width="2.5" fill="none"/>'
    '<path d="M60,240 C200,200 400,110 600,40 L600,120 C400,170 200,260 60,300 Z" fill="#38bdf8" fill-opacity=".2"><animate attributeName="d" dur="6s" repeatCount="indefinite" values="M60,240 C200,200 400,110 600,40 L600,120 C400,170 200,260 60,300 Z;M60,262 C200,222 400,132 600,72 L600,88 C400,148 200,238 60,278 Z;M60,240 C200,200 400,110 600,40 L600,120 C400,170 200,260 60,300 Z"/></path>'
    '<circle cx="60" cy="270" r="5" fill="#fbbf24"/><circle cx="600" cy="80" r="5" fill="#fbbf24"/>'
    '<circle cx="330" cy="165" r="5" fill="#fbbf24"><animate attributeName="opacity" values="0;0;1;1;0" dur="6s" repeatCount="indefinite"/></circle>'
    '<text x="300" y="140" fill="#fbbf24" font-size="12">AI 推荐：带最宽处<animate attributeName="opacity" values="1;1;0;0;1" dur="6s" repeatCount="indefinite"/></text>'
    '<text x="20" y="335" fill="#9aa8bd" font-size="13">蓝带 = 标定曲线的不确定度。在最宽处补一个点，整条带收窄得最多——用最少的测量完成标定</text>', "主动学习：测哪里最值（动画）")

# 9. 逻辑回归
SVG["logreg"] = _svg(
    '<line x1="60" y1="300" x2="600" y2="300" stroke="#475569"/><line x1="60" y1="60" x2="60" y2="300" stroke="#475569"/>'
    '<path d="M60,290 C250,290 270,70 330,70 S560,70 600,70" stroke="#5eead4" stroke-width="2.5" fill="none" transform="translate(0,0)"/>'
    + "".join(f'<circle cx="{x}" cy="290" r="5" fill="#38bdf8"/>' for x in (90, 130, 170, 220, 260))
    + "".join(f'<circle cx="{x}" cy="72" r="5" fill="#f87171"/>' for x in (300, 360, 420, 480, 540))
    + '<text x="70" y="320" fill="#38bdf8" font-size="12">伪缺陷（灰尘、水渍）</text><text x="430" y="100" fill="#f87171" font-size="12">真缺陷</text>'
    '<text x="20" y="345" fill="#9aa8bd" font-size="13">p = 1/(1+e^-(w·x+b))。学习率太大损失振荡，太小学不动；正则防止死记训练样本</text>', "逻辑回归：把特征压成“是缺陷的概率”")

# 10. 可信弃权
SVG["abstain"] = _svg(
    '<line x1="60" y1="300" x2="600" y2="300" stroke="#475569"/><line x1="60" y1="60" x2="60" y2="300" stroke="#475569"/>'
    '<path d="M60,90 C160,250 260,280 330,270 S500,180 600,90" stroke="#fbbf24" stroke-width="2.5" fill="none"/>'
    '<line x1="330" y1="60" x2="330" y2="300" stroke="#c084fc" stroke-dasharray="4 4"><animate attributeName="x1" values="200;330;460;330;200" dur="7s" repeatCount="indefinite"/><animate attributeName="x2" values="200;330;460;330;200" dur="7s" repeatCount="indefinite"/></line>'
    '<text x="70" y="80" fill="#9aa8bd" font-size="12">不弃权：漏检代价大</text><text x="470" y="80" fill="#9aa8bd" font-size="12">全交人：复核成本大</text>'
    '<text x="290" y="320" fill="#c084fc" font-size="12">弃权阈值</text>'
    '<text x="20" y="345" fill="#9aa8bd" font-size="13">总代价 = 50×漏检 + 5×过杀 + 1×复核。AI 拿不准（与测高矛盾、压线、形状不清）就交给人</text>', "弃权—代价曲线：AI 判不了就交给人（动画）")

# 11. 统计验收
SVG["stats"] = _svg(
    '<rect x="80" y="80" width="200" height="150" fill="none" stroke="#475569"/><line x1="180" y1="80" x2="180" y2="230" stroke="#475569"/><line x1="80" y1="155" x2="280" y2="155" stroke="#475569"/>'
    '<text x="105" y="125" fill="#4ade80" font-size="13">真阳 TP</text><text x="195" y="125" fill="#f87171" font-size="13">漏检 FN</text>'
    '<text x="105" y="200" fill="#fbbf24" font-size="13">过杀 FP</text><text x="200" y="200" fill="#4ade80" font-size="13">真阴 TN</text>'
    '<text x="320" y="110" fill="#e6ecf5" font-size="14">敏感性 = TP/(TP+FN)</text><text x="320" y="140" fill="#e6ecf5" font-size="14">特异性 = TN/(TN+FP)</text>'
    '<text x="320" y="190" fill="#9aa8bd" font-size="13">样本有限，比例本身会波动；</text><text x="320" y="212" fill="#9aa8bd" font-size="13">验收看 Clopper–Pearson 单侧 95% 下限</text>'
    '<text x="20" y="300" fill="#e6ecf5" font-size="14">299 件 NG 全检出：下限 = 0.05^(1/299) ≈ 0.990，恰好达到 99%——漏一件就不达标</text>', "敏感性、特异性与置信下限")

# 12. 触发
SVG["trigger"] = _svg(
    '<line x1="60" y1="120" x2="600" y2="120" stroke="#475569"/><text x="20" y="100" fill="#e6ecf5" font-size="13">软件触发：命令到曝光有 10–50 ms 抖动</text>'
    + "".join(f'<rect x="{100 + i * 100 + j}" y="110" width="20" height="20" fill="#f87171" fill-opacity=".7"/>' for i, j in enumerate([0, 18, -12, 25, -6]))
    + '<line x1="60" y1="240" x2="600" y2="240" stroke="#475569"/><text x="20" y="220" fill="#e6ecf5" font-size="13">硬件位置触发（FPGA PSO）：按编码器位置拍，抖动 &lt;10 µs</text>'
    + "".join(f'<rect x="{100 + i * 100}" y="230" width="20" height="20" fill="#4ade80" fill-opacity=".8"/>' for i in range(5))
    + '<rect x="0" y="105" width="8" height="150" fill="#fbbf24"><animate attributeName="x" values="60;600" dur="4s" repeatCount="indefinite"/></rect>'
    '<text x="20" y="320" fill="#9aa8bd" font-size="13">台子在动，时间不准 = 位置不准 → 图像错位、拼接出错</text>', "触发方式：按时间拍还是按位置拍（动画）")

# 13. 相机选型
SVG["camera"] = _svg(
    '<rect x="60" y="80" width="160" height="120" rx="8" fill="#1e293b" stroke="#7dd3fc"/><text x="90" y="145" fill="#e6ecf5" font-size="13">传感器</text>'
    '<text x="250" y="100" fill="#e6ecf5" font-size="13">像素尺寸：决定物方像素（÷ 放大倍率）</text>'
    '<text x="250" y="128" fill="#e6ecf5" font-size="13">分辨率 × 像素 = 靶面：决定视场</text>'
    '<text x="250" y="156" fill="#e6ecf5" font-size="13">满阱 / 读出噪声：决定动态范围与暗信号</text>'
    '<text x="250" y="184" fill="#e6ecf5" font-size="13">全局 / 卷帘快门：运动中是否斜切</text>'
    '<text x="250" y="212" fill="#e6ecf5" font-size="13">黑白 / 彩色：彩色 Bayer 有效分辨率减半</text>'
    '<text x="20" y="300" fill="#9aa8bd" font-size="13">选型顺序：先由缺陷尺寸定分辨率 → 选 NA → 由视场定倍率 → 让像素满足奈奎斯特 → 再看节拍与光强</text>', "工业相机怎么选")

TOPICS = [
    {"key": "dispersion", "name": "棱镜色散与阿贝数", "kw": ["色散", "棱镜", "阿贝", "折射率", "玻璃", "sellmeier", "偏向角"],
     "text": "**色散**：玻璃的折射率随波长变化，短波（紫、蓝）折射率大、偏折多，长波（红）偏折少，所以白光过棱镜会展开成彩虹。\n\n- **阿贝数 V** 衡量色散强弱：V 越小色散越强。N-SF11 约 25.7（强色散），N-BK7 约 64.2（弱色散）。\n- **最小偏向角**：光线在棱镜内平行于底边时偏向角最小，此时入射角与出射角对称。\n- 本实验用强色散玻璃做**色散物镜**，目的就是让不同颜色“分得开”，焦点沿轴向拉开。",
     "baike": "色散", "search": "棱镜色散 阿贝数"},
    {"key": "confocal", "name": "色散共聚焦测量", "kw": ["共聚焦", "颜色即高度", "彩虹", "峰值", "波长", "标定", "量程", "焦面", "测头", "台阶"],
     "text": "**色散共聚焦**：色散物镜让不同波长聚焦在不同深度（蓝近红远）。只有恰好聚焦在样品表面的那个颜色能穿过针孔，所以回光光谱的**峰值波长**就对应表面高度。\n\n- 样品升高 → 表面更靠近物镜 → 焦距更短的**蓝光**被选中 → 峰值向短波移动。\n- **量程** = 400 nm 焦面与 700 nm 焦面之间的距离。\n- 真机焦距有公差、装调有零点偏移，所以必须用**已知高度的标准台阶片**标定 λ–z 曲线。",
     "baike": "共聚焦显微镜", "search": "色散共聚焦 光谱共焦 原理"},
    {"key": "pinhole", "name": "共聚焦针孔", "kw": ["针孔", "au", "艾里单位", "半高宽", "信噪比", "轴向响应"],
     "text": "**针孔**放在探测器前、与焦点共轭：聚焦在表面的光穿过针孔，离焦光被挡住。\n\n- 针孔小：离焦光挡得干净，轴向响应峰**更窄**（分辨好），但进光少、**噪声更明显**。\n- 针孔大：信号强，但峰变宽、层析能力下降。\n- 常用 **0.4–1.0 AU**（艾里单位）作为折中。",
     "baike": "共聚焦显微镜", "search": "共聚焦 针孔大小 艾里单位"},
    {"key": "na", "name": "数值孔径与分辨率", "kw": ["na", "数值孔径", "分辨率", "艾里", "瑞利", "物镜", "0.44", "0.61", "衍射"],
     "text": "**数值孔径 NA = n·sinθ**，θ 是物镜接收光锥的半角。NA 越大，物镜收集的光锥越宽。\n\n- **横向分辨率**（瑞利判据）r = 0.61λ/NA；共聚焦可写成 d ≈ 0.44λ/NA。\n- 例：405 nm、NA 0.95 → d ≈ 0.188 µm，可以达到 0.2 µm 指标。\n- 代价：**景深** ≈ λ/NA² 急剧变浅、**工作距离**变短、视场变小。选型永远是在分辨率、景深、视场之间权衡。",
     "baike": "数值孔径", "search": "数值孔径 NA 分辨率 显微镜"},
    {"key": "dof", "name": "景深", "kw": ["景深", "离焦", "dof", "清晰", "糊", "倾斜"],
     "text": "**景深**是样品离焦多少仍算清晰的范围，近似 DOF ≈ λ/NA² + e/(M·NA)（e 为像素尺寸）。\n\n- 10×/0.28 约 8 µm；50×/0.55 只有约 2 µm。\n- 楔角片在托盘孔里会倾斜，灰尘浮在表面上方数微米：景深太浅时它们会糊掉，反而能用来**区分灰尘与麻点**。\n- 景深不够时：降低 NA、加自动对焦，或用色散共聚焦直接测高。",
     "baike": "景深", "search": "景深 数值孔径 显微"},
    {"key": "darkfield", "name": "暗场与明场照明", "kw": ["暗场", "明场", "光源", "环形光", "同轴", "背光", "穹顶", "照明", "散射", "亮", "入射角"],
     "text": "**暗场**：低角度斜射光，光滑表面把光镜面反射到物镜外，只有划痕、麻点等缺陷把光**散射**进物镜——背景黑、缺陷亮，微小缺陷对比度极高。\n\n- **暗场条件**：光源入射角（离光轴）的正弦要大于物镜 NA，否则直射反光进镜头，暗场退化成亮场。\n- **同轴明场**：背景亮、缺陷暗，适合看平整表面的反射率差异，但对微小麻点对比度低。\n- **背光**：透明玻璃几乎全透，只能看到不透光的异物和崩边轮廓。\n- **穹顶漫射**：消除反光，适合曲面，但缺陷对比度最低。",
     "baike": "暗场显微镜", "search": "暗场照明 明场 机器视觉 光源选型"},
    {"key": "sampling", "name": "像素采样与奈奎斯特", "kw": ["像素", "采样", "奈奎斯特", "视场", "倍率", "放大", "物方"],
     "text": "**物方像素** = 传感器像素 ÷ 放大倍率，它决定一个像素在工件上代表多大。\n\n- **奈奎斯特**：物方像素 ≤ 光学分辨率的一半，像素才不会成为瓶颈；否则再好的物镜也被像素拖累。\n- **视场** = 传感器尺寸 ÷ 放大倍率。倍率越高看得越细，但一个 Φ2.6 mm 的孔径要拍更多张，节拍变慢。\n- 例：3.45 µm 像素 + 10× → 0.345 µm；NA 0.28、525 nm 分辨率 1.14 µm，满足奈奎斯特。",
     "baike": "奈奎斯特采样定理", "search": "工业相机 像素 视场 镜头 选型 计算"},
    {"key": "camera", "name": "工业相机选型", "kw": ["相机", "传感器", "快门", "卷帘", "全局", "满阱", "噪声", "曝光", "帧率", "彩色", "黑白", "增益", "饱和"],
     "text": "**相机选型看五个量**：\n\n1. **像素尺寸**：配合倍率决定物方像素；\n2. **分辨率 × 像素 = 靶面**：决定视场；\n3. **满阱与读出噪声**：决定能分辨多暗的缺陷、多亮会饱和；\n4. **快门**：全局快门运动中不变形；卷帘快门逐行曝光，扫描时图像会斜切；\n5. **黑白 / 彩色**：彩色 Bayer 每个颜色只采 1/4 像素，检测一般用黑白。\n\n曝光太长会拖影、太亮会饱和（饱和后缺陷与背景一样白，信息丢失）。",
     "baike": "工业相机", "search": "工业相机选型 全局快门 卷帘快门 像素"},
    {"key": "gp", "name": "高斯过程与主动学习", "kw": ["高斯过程", "主动学习", "不确定", "推荐", "选点", "预算", "gp"],
     "text": "**高斯过程回归**不仅给出拟合曲线，还给出每处的**不确定度**（蓝带）。\n\n- 没有测点的地方（两端外推区、测点间大空隙）不确定度最大。\n- **主动学习**：下一个点测在不确定度最大处，带收窄得最多，用最少测量完成标定。\n- 经验：先测两端，再按 AI 推荐补点，5–6 个点通常就够了。",
     "baike": "高斯过程", "search": "高斯过程回归 主动学习 直观理解"},
    {"key": "logreg", "name": "逻辑回归与训练", "kw": ["逻辑回归", "学习率", "正则", "损失", "训练", "权重", "特征", "过拟合", "标注"],
     "text": "**逻辑回归**把特征（亮度、面积、形状、测高……）加权求和后压成 0–1 的概率：是真缺陷的可能性。\n\n- **学习率**过大：损失振荡甚至发散；过小：下降太慢。\n- **正则化**惩罚过大的权重，防止死记训练样本（过拟合）。\n- 看**特征权重**：权重最大的特征往往对应最关键的物理，比如测高为正（浮在表面上）多半是灰尘。\n- 模型只回答“是不是缺陷”，“合不合格”由企业规范的确定性规则判定。",
     "baike": "逻辑回归", "search": "逻辑回归 学习率 正则化 直观"},
    {"key": "abstain", "name": "可信弃权与代价", "kw": ["弃权", "可信", "复核", "代价", "漏检", "过杀", "混淆", "阈值", "置信"],
     "text": "**可信弃权**：AI 拿不准时不硬判，交给人复核。\n\n- 可信度 = 置信度 − 集成分歧 − 物理矛盾（与测高结论冲突）− 临界尺寸（压在规范限值附近）。\n- **代价**：漏检 50、压线放行 25、过杀 5、复核 1。弃权太少漏检多，太多复核成本高，最优点在曲线最低处。\n- 复核率须 ≤30%，否则达不到 5 倍人工效率。",
     "baike": "混淆矩阵", "search": "选择性预测 拒识 置信度 机器学习"},
    {"key": "stats", "name": "统计验收", "kw": ["敏感性", "特异性", "clopper", "置信下限", "盲测", "验收", "上岗", "下限"],
     "text": "**敏感性** = 检出的 NG / 全部 NG；**特异性** = 放行的 OK / 全部 OK。\n\n- 样本有限，比例本身会波动；验收看的是 **Clopper–Pearson 单侧 95% 下限**：“有 95% 把握不低于”的值。\n- 299 件 NG 全部检出时，下限恰为 0.05^(1/299) ≈ 0.990——漏一件就不达标。\n- 三个指标是“且”的关系：任何一项不达标都不能签“通过”。",
     "baike": "置信区间", "search": "Clopper-Pearson 置信区间 敏感性 特异性"},
    {"key": "trigger", "name": "扫描与触发", "kw": ["触发", "编码器", "pso", "fpga", "扫描", "路径", "蛇形", "节拍", "速度", "托盘", "错位"],
     "text": "**触发方式**：\n\n- 软件触发从发命令到曝光有 10–50 ms 抖动，台子在动，位置就错了，图像错位。\n- **硬件位置触发（FPGA PSO）**按编码器位置直接触发相机，抖动 <10 µs。\n- **扫描路径**：蛇形路径省去每行回程；速度过快（>30 mm/s）平台振动会拖影。整盘节拍要 ≤120 s。",
     "baike": "编码器", "search": "位置同步输出 PSO 飞拍 机器视觉"},
    {"key": "cnn", "name": "卷积神经网络与浏览器内训练", "kw": ["卷积", "cnn", "深度学习", "webgl", "gpu", "显著图", "卷积核", "增强", "类别加权", "感受野"],
     "text": "**卷积网络**直接吃图像块，用一层层 3×3 卷积核自己学“边缘、斑点、条纹”这类特征，不再需要手工设计面积、亮度、长宽比。\n\n- **数据增强**：缺陷没有方向，旋转、翻转 8 种变换都是同一个样本，等于把数据扩大 8 倍。\n- **类别加权**：真缺陷与伪缺陷数量悬殊时，让少数类在损失里“说话声音一样大”。\n- **显著图**：输出对输入的梯度，看网络到底在看缺陷本身还是背景——防止“走捷径”。\n- **小样本陷阱**：只有几十个标注时，几万个参数的网络往往不如手工特征 + 逻辑回归。\n- 本实验在你自己的显卡上用 WebGL 训练；GPU 浮点在不同显卡上不逐位一致，所以成绩仍按逻辑回归的确定性结果计。",
     "baike": "卷积神经网络", "search": "卷积神经网络 入门 可视化"},
    {"key": "module", "name": "光模块：耦合、端面与眼图", "kw": ["光模块", "800g", "耦合", "对准", "端面", "iec", "眼图", "pam4", "误码", "回波", "隔离器", "插损", "算力中心"],
     "text": "**800G 光模块**有 8 路激光，每路 100 Gb/s PAM4。\n\n- **耦合**：单模纤芯模场直径约 9 µm，横向偏 1 µm 损耗约 0.2 dB，偏 3 µm 接近 2 dB，所以要六轴主动对准。\n- **端面**（IEC 61300-3-35）：A 纤芯区不允许任何划痕与缺陷；污染要先清洁再复检，不能直接判废。\n- **回波**：端面瑕疵和平行表面把光反射回激光器，形成多径干扰，PAM4 眼图被糊住——所以端面斜抛 8°、隔离器用双折射楔形片。\n- FEC 前误码门限约 2.4×10⁻⁴。",
     "baike": "光模块", "search": "800G 光模块 结构 原理"},
    {"key": "lidar", "name": "激光雷达与双楔棱镜扫描", "kw": ["激光雷达", "lidar", "点云", "risley", "双楔", "双楔棱镜", "楔形", "扫描", "视窗", "幽灵点", "自动驾驶", "覆盖率", "盲区", "转速比"],
     "text": "**旋转双楔棱镜**：每片楔形片偏折 δ = (n−1)α，两片以不同转速旋转，偏折矢量相加扫出花瓣轨迹。\n\n- **视场** = 2(δ₁+δ₂)；两片楔角不同时中心出现**盲区**，半径 δ₁−δ₂。\n- **转速比**为简单有理数时轨迹很快闭合重复，积分再久也不会更密；“不重复”扫描覆盖率随时间增长。\n- **视窗瑕疵**：散射光直接进接收器形成近处幽灵点；透过率下降使最远探测距离缩短。",
     "baike": "激光雷达", "search": "Risley 棱镜 激光雷达 非重复扫描"},
    {"key": "fso", "name": "星间激光通信：链路、超前瞄准与抖动", "kw": ["星间", "激光通信", "星座", "卫星", "超前", "瞄准", "发散", "链路预算", "抖动", "快反镜", "fsm", "低轨"],
     "text": "**链路预算**（dB 相加）：发射功率 + 发射增益 + 接收增益 − 自由空间损耗 − 光学损耗 − 指向损耗。\n\n- 高斯光束发散半角 θ = λ/(πw₀)，80 mm 口径、1550 nm 约 12 µrad，几千公里外光斑几十米。\n- **超前瞄准角** θ = 2v⊥/c，约 26–40 µrad，比光束还宽，必须按物理直接算出来补偿。\n- **平台抖动**：快反镜闭环抑制低频，控制延迟大时会“慢半拍”甚至放大抖动；用自回归模型预测几毫秒后的抖动做前馈，可显著降低断链。",
     "baike": "空间激光通信", "search": "星间激光通信 超前瞄准角 链路预算"},
]
TOPIC = {t["key"]: t for t in TOPICS}

# 步骤 → 主题（“讲解本步”用）
STEP_TOPIC = {1: "dispersion", 2: "dispersion", 3: "confocal", 4: "confocal", 5: "pinhole", 6: "na", 7: "confocal", 8: "gp",
              9: "gp", 10: "confocal", 11: "trigger", 12: "trigger", 13: "trigger", 14: "darkfield", 15: "darkfield",
              16: "sampling", 17: "logreg", 18: "logreg", 19: "abstain", 20: "abstain", 21: "abstain", 22: "darkfield",
              23: "darkfield", 24: "stats", 25: "stats", 26: "stats"}


def _best(text):
    t = (text or "").lower()
    best, score = None, 0
    for tp in TOPICS:
        s = sum(len(k) for k in tp["kw"] if k in t)
        if s > score:
            best, score = tp, s
    return best


def match(text, step=None, context=""):
    """按关键词匹配主题：先看学生的问题本身，再看所在页面 / 参数，最后用当前步骤的主题。"""
    return _best(text) or _best(context) or TOPIC.get(STEP_TOPIC.get(step or 0, ""), TOPIC["confocal"])


def resources(tp, extra_keywords=()):
    """学习资源：百科词条 + 视频 / 慕课 / 文献的搜索入口。全部是真实可打开的站点入口，不编造具体页面。
    大模型给的延伸关键词（针对这次问答）排在前面，主题通用入口排在后面。"""
    s = tp["search"]
    out = [{"title": f"百度百科：{tp['baike']}", "url": f"https://baike.baidu.com/item/{quote(tp['baike'])}", "src": "百科"}]
    for k in list(extra_keywords)[:2]:
        k = str(k)[:30]
        if k:
            out.append({"title": f"B 站视频：{k}", "url": f"https://search.bilibili.com/all?keyword={quote(k)}", "src": "视频"})
    out += [
        {"title": f"B 站视频：{s}", "url": f"https://search.bilibili.com/all?keyword={quote(s)}", "src": "视频"},
        {"title": f"中国大学 MOOC：{tp['name']}", "url": f"https://www.icourse163.org/search.htm?search={quote(tp['name'])}", "src": "慕课"},
        {"title": f"百度学术：{s}", "url": f"https://xueshu.baidu.com/s?wd={quote(s)}", "src": "文献"},
    ]
    return out
