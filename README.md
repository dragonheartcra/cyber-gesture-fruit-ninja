# 🍉 手势切水果 (Gesture Fruit Ninja)

一个用 **HTML + CSS + JavaScript** 写的纯前端小游戏：打开摄像头，用**隔空手势**切水果，对着麦克风**大喊**放出全屏狮吼功。基于 p5.js / p5.sound / MediaPipe Hands 实现，PC 与手机横竖屏均可游玩。

---

## 📁 项目结构

```
gesture-fruit-ninja/
├── index.html    → 页面结构、HUD、手势图鉴
├── style.css     → 赛博霓虹视觉、竖屏响应式
└── sketch.js     → 游戏主循环、AI 手势识别、音效合成、物理与粒子
```

全部逻辑都在上面三个文件里，没有构建步骤、没有 npm 依赖，第三方库（p5.js、MediaPipe Hands）通过 CDN 引入。

---

## ✨ 核心特性

### 1. 五种手势 + 一种声控，全自动切换武器
不需要手动点选，摆什么手势就切什么刀：

| 触发方式 | 技能 | 效果 |
| :--- | :--- | :--- |
| ☝️ **伸一根手指** | 疾风剑 | 青色激光刀，灵敏精准切割 |
| ✌️ **伸两根手指** | 紫电重剑 | 紫色宽刃，判定范围翻倍，切中额外 **+1 分** |
| 🖐️ **五指张开** | 烈焰手刀 | 挥手掌也能切水果，同时展开护盾**弹飞炸弹 +2 分** |
| 👌 **拇指食指捏合** | 引力旋涡 | 把全屏水果吸向指尖并绞碎（不吸炸弹） |
| ✊ **握拳** | 寒冰领域 | 消耗能量，全场进入 32% 慢动作 |
| 🎤 **对着麦克风大喊 / 拍手** | 狮吼功 | 声波秒杀全屏水果，直接震碎所有炸弹 |

### 2. 纯 WebAudio 合成音效
零音频素材依赖，全部用 `p5.Oscillator` / `p5.Noise` / `p5.BandPass` / `p5.Envelope` 实时合成：挥刀破空声随速度变化、水果有专属音高、连击升调、炸弹低频轰鸣、冰晶琶音、狮吼和弦震爆。

### 3. 移动端与低配设备兜底
- 全端使用 lite 轻量模型（2MB），识别快、发热低。
- 6 秒无识别结果会自动切换 CPU 推理模式重试一次。
- 手机竖屏下自动换算摄像头裁剪偏移并调整抛射物理，指哪切哪。
- 摄像头不可用时，可用单指/双指划屏或鼠标继续玩。

---

## 🚀 运行方式

### 本地运行
需要摄像头/麦克风权限，必须通过 HTTP 服务打开（不能直接双击 `index.html`）：

- VS Code 装 **Live Server** 插件，右键 `index.html` → Open with Live Server
- 或命令行：
```bash
python -m http.server 8088
# 浏览器访问 http://127.0.0.1:8088
```

### 部署到 Cloudflare Pages
1. 把仓库推到 GitHub
2. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → 选择本仓库
3. 构建配置全部留空：
   - Framework preset：`None`
   - Build command：**留空**
   - Build output directory：`/`
4. Deploy 完成后用 HTTPS 域名访问，手机可直接授权摄像头与麦克风

> 摄像头与麦克风要求 HTTPS 或 localhost 环境。

---

## 🛠 技术栈

| 技术 | 用途 |
| :--- | :--- |
| HTML / CSS / JavaScript | 页面结构、视觉样式、全部游戏逻辑 |
| p5.js 1.9.4 | Canvas 渲染、主循环、手势骨骼绘制 |
| p5.sound 1.9.4 | 实时合成所有音效 |
| MediaPipe Hands | 浏览器端 21 点手部关键点识别 |
| Web Audio API / getUserMedia | 麦克风音量检测、摄像头视频流 |

---

## 🔒 隐私

摄像头画面与麦克风音频**全部在本地浏览器内实时处理**，不上传、不录制、不存储，也没有任何后端服务。
