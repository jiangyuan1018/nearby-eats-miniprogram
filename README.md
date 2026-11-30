# 附近吃啥

饭点打开，点「帮我抽一家」，看附近一间正餐馆的类别、地址和直线距离。想去就点「就吃这家」看位置，想继续挑就点「换一家」。

## 1. 先在电脑上抽一家

1. 安装并打开微信开发者工具，选「小程序 → 导入」。项目目录选包含 `project.config.json` 的文件夹。如果从 GitHub 下载了 ZIP，先解压。[下载微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
2. 工具若提供「游客模式」，可用它看本地演示。若导入页要求 AppID，选自己的小程序或小程序测试号。项目类型选「小程序」，导入后点「编译」。[微信测试号说明](https://developers.weixin.qq.com/miniprogram/dev/devtools/sandbox.html)
3. 首次打开默认是 **演示模式**。点 **帮我抽一家 → 换一家 → 就吃这家**，即可看到第二家示例餐馆的离线位置图。点「返回餐馆卡片」可继续抽。换过店可以「回看上一家」，结束本轮仍可「回看最后一家」。

演示内置 5 家虚构餐馆，无需 Node、地图 Key、后端或真实定位。想试地标选择，可点「输入附近地标」，用预填的「上海市」「人民广场」搜索。

## 2. 在本机查询真实餐馆

1. 准备 **Node.js 22 或更高版本**。在腾讯位置服务创建 Key，启用 **WebService API**。在「配额管理 → 账户额度 → 地点搜索 → 配额分配」给该 Key 分配已有的日额度和每秒并发量，两项都要大于 0。签名校验需使用这个 Key 对应的 SK。授权 IP 方式需填写电脑的公网出口 IP。[Key 管理](https://lbs.qq.com/dev/console/application/mine) · [授权方式](https://lbs.qq.com/faq/serverFaq/webServiceKey) · [配额管理](https://lbs.qq.com/dev/console/quotaImprove)
2. 在 Mac 终端输入 `cd` 加空格，把项目文件夹拖进终端并回车。执行下面的命令，在 `server/.env` 中填写 `TENCENT_MAP_KEY`。启用了签名校验时，还需填写 `TENCENT_MAP_SK`。命令会保留已有配置，Key 和 SK 只放在本机后端。

   ```sh
   cp -n server/.env.example server/.env
   open -e server/.env
   ```

3. 保存后运行 `npm start` 并保持终端打开。默认地址为 `http://127.0.0.1:3000`。无需安装 npm 依赖。修改后端配置后，按 Ctrl+C 停止服务，再运行 `npm start`。
4. 开发者工具「详情 → 本地设置」勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。小程序中点 **真实模式 → 输入附近地标**，例如搜索「上海市 / 人民广场地铁站」，按地址选中正确的地标，就能抽到附近餐馆。选错同名地标时，返回地标页可直接改选另一条地址。「连接设置 → 检测并使用」可单独检查后端连接，不消耗地点搜索额度。[微信网络说明](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html)

**当前位置**只在主动点「帮我抽一家」或「使用当前位置」后获取。要使用设备定位，在微信公众平台的开发管理中查看当前账号的服务类目和 `wx.getLocation` 接口权限，并填写「用户隐私保护指引」。模拟器使用模拟位置。拒绝定位或账号暂时无法开通时，点「输入附近地标」即可继续。若页面提供「更改定位授权」，可从这里打开微信设置，返回后点「重新定位」。常去的地标可点「设为常用地标」，下次打开在它下面点「在这里抽一家」。已经开始抽店时，也可从「输入附近地标」切回常用地标。[定位接口和开放类目](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.getLocation.html) · [隐私指引](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html)

## 3. 用自己的手机体验

1. 在微信开发者工具用有该 AppID 开发权限的微信登录，导入项目时选择自己的 AppID。只看演示可直接点工具顶部「预览」，用微信扫码。微信小程序测试号也支持真机预览。[微信测试号说明](https://developers.weixin.qq.com/miniprogram/dev/devtools/sandbox.html)
2. 要搜真实餐馆，让手机与电脑连上同一 Wi-Fi。在电脑项目目录运行 `npm run phone`，保持终端运行。它会打印电脑的局域网地址，例如 `http://192.168.1.23:3000`。
3. 在手机小程序点 **真实模式 → 连接设置**，填写终端实际显示的地址，点「检测并使用 → 返回抽店」。再点「输入附近地标」，选中地标后点「就吃这家」查看微信地图。

**Mac 上生成私人预览码**也可用 `npm run preview`。把自己的 AppID 填入项目根目录 `project.private.config.json` 的顶层 `appid` 字段，保留已有字段。文件尚未创建时可写 `{"appid":"你的 AppID"}`。先启动 `npm run phone`，再从同一项目目录的第二个终端运行预览命令。成功后在「下载 → 附近吃啥预览」打开新生成的 PNG 扫码。若检测到唯一可用的电脑局域网地址，预览包会预填。手机先前保存的地址优先。自定义端口或多网卡时，可在「连接设置」手动更新。若命令超时，按终端提示导入专用预览目录，并在工具提示时选「信任并运行」。遇到 `INVALID_LOGIN / access_token expired`，在**电脑的微信开发者工具**选「切换账号」，用本人微信扫码，再运行预览命令。[微信命令行预览](https://developers.weixin.qq.com/miniprogram/dev/devtools/cli.html)

**手机连不上**时，核对电脑服务仍在运行，手机填写的是电脑局域网 IP。电脑换了 Wi-Fi 后，按 Ctrl+C 停止旧服务，重新运行 `npm run phone`，将新地址填回手机。若仍连不上，检查同一网段能否互访、微信的本地网络权限和电脑防火墙。多张网卡时，可在 `server/.env` 设置 `HOST` 为电脑当前 Wi-Fi 的局域网 IPv4，再运行 `npm run phone`。离开 Wi-Fi 后，只要小程序还保留当前页面，已抽到的这一轮仍能换店和回看。新搜索需要重新连上电脑。微信地图底图和导航取决于手机网络。[微信局域网通信](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/mDNS.html)

## 搜索范围与验证

**每轮的范围**是中心周边 800 米。腾讯搜索使用 GCJ-02 坐标和 `nearby(纬度,经度,800,0)`，关闭扩圈，每轮只查一页最多 20 条。后端按分类和名称筛选正餐，剔除重复、超距和资料不全的店，以 `_distance` 显示直线距离。若设备报告的水平定位精度超过 800 米，卡片会说明距离以本次定位点为准，可改用地标。换店、回看均使用本轮结果。更换地标遇到空结果或搜索失败时，可重试或点「回到刚才的店」。腾讯返回 121 时，先检查这个 Key 的地点搜索额度分配。当天额度用完可次日重试。[地点搜索](https://lbs.qq.com/service/webService/webServiceGuide/webServiceSearch) · [POI 分类](https://lbs.qq.com/service/webService/webServiceGuide/webServiceAppendix) · [微信打开位置](https://developers.weixin.qq.com/miniprogram/dev/api/location/wx.openLocation.html)

在根目录运行 `npm test` 可检查抽店、地图参数、定位拒绝、断网重试、单轮调用次数及预览工具。自动测试使用受控数据。

已在微信开发者工具模拟器实际点通演示抽店、换店、查看位置、返回。使用真实腾讯 Key 从上海人民广场地铁站搜得 17 家不同餐馆，地标搜索一次、整轮周边搜索一次。每次结果随地点和时间变化。个人微信的扫码、手机定位授权与真机地图需在手机上确认。
