# 附近吃啥

饭点点一下，看附近一家正餐馆的类别、地址和直线距离。想去就点「就吃这家」看位置，想继续挑就点「换一家」。

## 1. 先在电脑上抽一家

1. 安装微信开发者工具，打开「小程序 → 导入」。从 GitHub 下载的 ZIP 要先解压，项目目录选能看到 `project.config.json` 的那一层。[下载微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
2. 工具提供「游客模式」时可用它看演示。若要求 AppID，选自己的小程序或小程序测试号，然后点「导入 → 编译」。[申请和使用测试号](https://developers.weixin.qq.com/miniprogram/dev/devtools/sandbox.html)
3. 首页默认是**演示模式**。点 **帮我抽一家**看第一家示例餐馆，再点 **换一家 → 就吃这家**看第二家的离线位置图。点「返回餐馆卡片」可继续挑。

演示内置 5 家虚构餐馆，无需 Key、定位或后端。点「输入附近地标」，还可以用预填的「上海市 / 人民广场」体验同名地标选择。

## 2. 在本机搜索真实餐馆

1. 准备 Node.js 22 或更新版本。到腾讯位置服务创建 Key，启用 **WebService API**。在「配额管理 → 账户额度 → 地点搜索 → 配额分配」中，把已有的日额度和每秒并发量分给这个 Key，两项都要大于 0。[管理 Key](https://lbs.qq.com/dev/console/application/mine) · [分配额度](https://lbs.qq.com/dev/console/quotaImprove)
2. 在 Mac 上打开终端，输入 `cd` 加空格，把项目文件夹拖进终端并回车。依次执行下面三行，打开本地配置。已有配置会保留。

   ```sh
   cp -n server/.env.example server/.env
   chmod 600 server/.env
   open -e server/.env
   ```

3. 将 Key 填在 `TENCENT_MAP_KEY=` 后。使用签名校验时，将同一 Key 的 SK 填在 `TENCENT_MAP_SK=` 后。使用 IP 授权时，在腾讯控制台填电脑的公网出口 IP。保存文件后运行 `npm start`，保持终端打开。项目无需安装 npm 依赖。修改配置后按 Ctrl+C 并重新启动。[腾讯授权方式说明](https://lbs.qq.com/faq/serverFaq/webServiceKey)
4. 在开发者工具「详情 → 本地设置」勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。小程序点 **真实模式 → 输入附近地标**，填「上海市」和「人民广场地铁站」，点「查找地标」，按地址选中一项即可抽店。选错可返回地标页改选。「连接设置 → 检测并使用」可检查本机服务 `http://127.0.0.1:3000`，不消耗搜索额度。[微信网络配置](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)

**用当前位置抽店**时，点击「帮我抽一家」才请求定位，模拟器使用模拟位置。在微信公众平台开发管理中确认当前账号的服务类目和 `wx.getLocation` 权限，并填写「用户隐私保护指引」。拒绝定位或账号没有权限时，仍可输入地标。常去的地方可「设为常用地标」，下次点「在这里抽一家」。[定位接口与类目](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.getLocation.html) · [隐私指引](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html)

## 3. 在自己的手机上体验

1. 用有该 AppID 开发权限的微信登录**微信开发者工具**。在工具中选自己的 AppID，点顶部「预览」，用微信扫码即可看演示。小程序测试号也支持真机预览。[微信测试号说明](https://developers.weixin.qq.com/miniprogram/dev/devtools/sandbox.html)
2. 要搜索真实餐馆，让手机和电脑连同一 Wi-Fi。在电脑项目目录运行 `npm run phone` 并保持运行。终端会显示电脑的局域网地址，例如 `http://192.168.1.23:3000`。
3. 在手机小程序点 **真实模式 → 连接设置**，填入终端实际显示的地址，点 **检测并使用 → 返回抽店**。选个地标，抽中后点「就吃这家」打开微信地图。

**在 Mac 上用命令生成预览码**也是可选的。将自己的 AppID 填入项目根目录 `project.private.config.json` 的顶层 `appid` 字段，保留已有字段。文件不存在时可写 `{"appid":"你的 AppID"}`。启动 `npm run phone` 后，在同一目录另开终端运行 `npm run preview`。成功后打开「下载 → 附近吃啥预览」里的 PNG 扫码。检测到唯一可用的局域网地址时预览包会预填，手机已保存的地址优先。换网后若预填地址已更新，可在「连接设置」点「检测预填地址」，连接成功后就能换到新地址。[微信命令行预览](https://developers.weixin.qq.com/miniprogram/dev/devtools/cli.html)

| 遇到什么 | 怎么继续 |
| --- | --- |
| 预览提示 `INVALID_LOGIN / access_token expired` | 在电脑的**微信开发者工具**选「切换账号」，本人微信扫码后再运行预览。若命令超时，按终端提示导入专用预览目录，并在工具提示时选「信任并运行」。 |
| 手机连不上电脑 | 确认 `npm run phone` 仍在运行，手机填的是电脑的局域网 IP。换 Wi-Fi 后重启服务并更新手机地址。再检查同一网段能否互访、微信本地网络权限和电脑防火墙。多网卡可在 `server/.env` 将 `HOST` 指定为当前 Wi-Fi 的局域网 IPv4。[微信局域网通信](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/mDNS.html) |
| 返回腾讯错误 121 | 检查该 Key 的地点搜索配额。当天额度已用完可次日重试。 |
| 搜到空结果或中途断网 | 可换地标或重试。已有餐馆时可回看上家或最后一家。保留当前页面时，断网也可换完本轮。新搜索需要连上电脑，微信地图底图和导航取决于手机网络。 |

## 搜索和验证

腾讯地点搜索使用 GCJ-02 坐标，`nearby(纬度,经度,800,0)` 固定 800 米并关闭扩圈。每轮查一页，最多 20 项，按分类和名称筛选正餐，剔除重复、超距和资料不全的店。卡片使用接口返回的直线距离 `_distance`。换店和回看均不查询腾讯。设备报告的水平定位精度超过 800 米时，卡片会提示可改选地标。[地点搜索](https://lbs.qq.com/service/webService/webServiceGuide/webServiceSearch) · [POI 分类](https://lbs.qq.com/service/webService/webServiceGuide/webServiceAppendix) · [打开位置](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.openLocation.html)

在项目根目录运行 `npm test` 可离线检查抽店、地图参数、定位拒绝、失败恢复和预览工具。开发者工具模拟器已实际点通演示抽店、换店、查看位置和返回。用真实 Key 从上海人民广场地铁站查到 17 家不同餐馆，地标和周边各查询一次。结果随地点和时间变化。首次扫码、手机定位授权和真机地图需在自己的手机上确认。
