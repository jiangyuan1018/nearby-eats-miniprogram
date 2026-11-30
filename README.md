# 附近吃啥

饭点打开，抽一家附近的正餐馆。每次只看一家，卡片写明类别、地址和直线距离。默认进入演示模式。

## 1. 先看演示

1. 打开微信开发者工具，选择「小程序 → 导入」，选择下载或克隆后的项目目录（能看到 `project.config.json` 的这一层）。[官方下载](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
2. 本地演示可使用游客模式。若工具显示登录框，可选「游客模式」。若导入页要求选择 AppID，可选「测试号」或自己的小程序 AppID。选择普通小程序项目，点「导入」。首次出现项目信任提示时选「信任并运行」，随后点顶部「编译」。
3. 保持「演示模式」，点 **帮我抽一家**。点「换一家」看下一张，点「就吃这家」看离线位置图，再返回卡片。最后一张仍可查看位置，也可点「结束本轮 → 再来一轮」。
4. 想试地标入口，点「输入附近地标」，保留预填的「上海市」「人民广场」，点「查找地标」，按名称和地址选择。

演示餐馆及落点是虚构样本。位置图按坐标标出搜索中心、餐馆及两者的相对方向，距离由这两个点计算。整个演示无需 Node、地图 Key、云服务或设备定位。位置图上还可主动打开微信地图。游客版开发者工具的原生地图可能提示底图鉴权失败。

## 2. 在电脑上查真实餐馆

1. 准备 **Node.js 22 或更高版本**。登录腾讯位置服务控制台，创建或选择应用及 Key，启用 **WebService API**，确认账号有「地点搜索」可用额度。授权方式可选服务端 IP 白名单，填电脑访问互联网时的公网出口 IP。本项目使用 Key 鉴权。开启强制签名的 Key 需另配适用的授权方式。项目无需安装 npm 依赖。[Key 管理](https://lbs.qq.com/dev/console/application/mine) · [Key 配置说明](https://lbs.qq.com/faq/serverFaq/webServiceKey) · [配额说明](https://lbs.qq.com/dev/console/quotaImprove)
2. 在 Mac「终端」输入 `cd` 加一个空格，把项目文件夹从访达拖入终端，按回车。执行以下命令创建本机配置，已有配置会保留。用文本编辑器打开 `server/.env`，将 Key 填在 `TENCENT_MAP_KEY=` 后并保存。

   ```sh
   cp -n server/.env.example server/.env
   ```

3. 在同一终端执行 `npm start`。看到监听地址 `http://127.0.0.1:3000` 后保持终端运行。改过配置时，用 Ctrl+C 停止服务，再执行 `npm start`。
4. 在开发者工具「详情 → 本地设置」确认已勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。点「编译 → 真实模式 → 输入附近地标」，填写所在城市和商场或地铁站，查找并选中正确地址，即可看到周边搜索结果。[微信网络配置](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)
5. 想以当前位置抽店，在真实模式首页点「帮我抽一家」并允许定位。模拟器使用工具中设置的模拟位置。账号需要支持的服务类目，并在小程序管理后台「开发 → 开发管理 → 接口设置」开通 `wx.getLocation`，在「设置 → 服务内容声明 → 用户隐私保护指引」说明位置用于附近餐饮检索。定位失败时，点主按钮「输入附近地标」继续。在地标页也可主动点「使用当前位置」。[定位接口和开放类目](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.getLocation.html) · [隐私授权说明](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html)

抽到店后可以中途换位置。等新位置出结果时，或新位置没找到店、搜索失败时，点「回到刚才的店」即可继续原来的进度。重试会沿用刚选的新位置。

真实模式采用 GCJ-02。一次地标查询搜索指定城市，一轮抽店只请求腾讯一页，最多 20 条，参数为 `nearby(纬度,经度,800,0)`。后端按官方餐饮分类、店名和必需字段筛选正餐，剔除重复地点及超出 800 米的数据。卡片的直线距离取自腾讯返回的 `_distance`，单位为米。换店只读取本轮已打乱的结果。缺 Key、断网或超额时，页面显示原因，可修复后重试。[地点搜索](https://lbs.qq.com/service/webService/webServiceGuide/webServiceSearch) · [POI 分类表](https://lbs.qq.com/service/webService/webServiceGuide/webServiceAppendix) · [微信打开位置](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.openLocation.html)

## 3. 在自己的手机上体验

1. 用自己的微信登录开发者工具，重新导入同一目录，在 AppID 栏填写自己有开发权限的小程序 AppID。点顶部「预览」，用该微信扫码。只看演示到这一步即可。
2. 要连本机真实后端，把手机和电脑连到同一 Wi-Fi。在 Mac「系统设置 → Wi-Fi → 当前网络的详细信息 → TCP/IP」查看电脑的 IPv4。假设是 `192.168.1.23`，将 `server/.env` 中的 `HOST` 改为 `192.168.1.23`，并把 `miniprogram/config.js` 中的 `apiBase` 改为 `http://192.168.1.23:3000`。请换成你电脑的实际地址，手机上的 `127.0.0.1` 指向手机自身。
3. 重启后端，在开发者工具重新编译、预览并扫码。手机内切到「真实模式」。如果微信拦截本地 HTTP，在这次开发预览的右上角「…」打开调试后重新进入。若仍连不上，确认手机允许微信访问本地网络、电脑防火墙允许 Node 的局域网入站连接，且 Wi-Fi 允许设备互访。调试结束可按 Ctrl+C 停止服务。[微信局域网通信](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/mDNS.html)

## 复核

已在微信开发者工具模拟器点通「抽店 → 换店 → 离线位置图 → 返回」，实测一轮 5 家各出现一次，也通过模拟器连到本机后端并看到了缺 Key 提示。

在项目根目录运行 `npm test` 可复查同轮调用次数、拒绝定位后的地标选择、换位置后恢复原卡、过期响应、空结果和故障重试等行为。联调使用本机 HTTP 后端，腾讯上游使用测试数据。实际门店、账号定位权限及手机微信地图需用自己的 Key、账号和设备确认。
