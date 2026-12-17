# willbedark 工作台（Willbedark Workbench）

把 SillyTavern（酒馆）改造成 willbedark 手机端观感的第三方扩展：五按钮底部导航、消息页、角色卡编辑时的实时预览面板。

## 一键安装（推荐）

酒馆顶部菜单 → **扩展** → **安装扩展**（Install extension）→ 在输入框里粘贴本仓库地址：

```
https://github.com/willbedark/willbedark-workbench
```

点安装，装完刷新页面即可。手机 Termux 版酒馆同样适用，装之前先在 Termux 里执行一次：

```bash
pkg install git -y
```

（酒馆安装第三方扩展是靠 `git clone` 拉取仓库，没有 git 会报错。）

## 更新

仓库里改了 `manifest.json` 的 `version` 并推送后，在酒馆「管理扩展程序」里点该扩展的**更新**按钮即可拉到新版，不需要再传文件。

## 主要功能

- **手机端五按钮导航**：主页 / 消息 / ＋ / 扩展 / 我，常驻可返回，子页面整页切换
- **消息页**：列出全部聊天存档，点进去就是对应聊天，不会多生成一条空存档
- **顶栏「消息功能」下拉**：开始新聊天、管理聊天文件
- **实时预览面板**：编辑角色卡时实时渲染对话气泡与原始 HTML，面板可拖动、可按住右下角自由缩放，最小 260×240，每个聊天各自独立的开关/尺寸/模式/自定义 CSS
- **角色卡创建页改造**：世界书 / 收藏 / 高级定义 / 更多… / 创建角色 一排圆角按钮；返回贴到 token 行最左；名字、标签、创作者注释收在头像右侧
- **深色皮肤 + 中文化**：扩展设置页文案汉化、首页快捷入口替换

## 安装方式二：手动

下载本仓库 zip，解压后把 `index.js`、`style.css`、`manifest.json` 平铺放进：

```
SillyTavern/public/scripts/extensions/third-party/willbedark-workbench/
```

（必须是平铺，不能多套一层文件夹。）刷新页面，在「扩展」里启用「willbedark 工作台」。

## 说明

- 仓库根目录必须是 `manifest.json`、`index.js`、`style.css` 三个文件平铺，酒馆才能认成扩展。
- 仓库需要是**公开**的；私有仓库安装时要额外配置 token。
- 适配 SillyTavern 1.19.x，其它版本如有元素 id 变动可能导致局部样式错位。
- 本扩展只改前端显示，不动酒馆服务端文件。

## 许可

MIT
