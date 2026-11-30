const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { phoneHostCandidates } = require('../server')

const defaultCli = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const qrName = '附近吃啥-开发预览.png'

function readConfig(filename, optional = false) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'))
  } catch (error) {
    if (optional && error.code === 'ENOENT') return {}
    throw new Error('无法读取 ' + path.basename(filename) + '，请确认文件存在且是有效的 JSON。')
  }
}

function cliFailure(result, diagnostic) {
  if (result.error?.code === 'ENOENT' || result.error?.code === 'EACCES') {
    return '未能启动微信开发者工具 CLI。请在 Mac 的「应用程序」安装官方开发者工具；安装位置不同可用 WECHAT_DEVTOOLS_CLI 指定其 cli 文件。'
  }
  if (/INVALID_LOGIN|access_token expired|未登录|请先登录/i.test(diagnostic)) {
    return '微信预览服务未接受当前登录凭证。请在开发者工具「微信开发者工具 → 切换账号」用本人微信扫码登录，确认有该 AppID 的开发权限后再运行 npm run preview。'
  }
  if (/invalid appid|无效.{0,4}appid|无.{0,5}开发权限|非.{0,5}开发者|not a developer|40013/i.test(diagnostic)) {
    return '微信未接受此 AppID 或当前账号的权限。请核对本机 project.private.config.json 的 appid，并用有开发权限的微信登录后重试。'
  }
  if (/服务端口|service port|CLI\/HTTP/i.test(diagnostic)) {
    return '请在微信开发者工具「设置 → 安全设置」开启服务端口，再运行 npm run preview。'
  }
  if (result.error?.code === 'ETIMEDOUT') return '等待微信预览超时。请确认开发者工具可以打开项目、网络正常，再重试。'
  const code = diagnostic.match(/\bcode\s*['"]?\s*:\s*(-?\d+)/i)?.[1]
  return '微信开发者工具未能生成预览' + (code ? '（错误码 ' + code + '）' : '') + '。请在工具中编译项目，并检查预览错误后重试。'
}

function isPng(bytes) {
  return bytes.length >= 57 &&
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0 &&
    bytes.subarray(-8, -4).toString('ascii') === 'IEND'
}

async function setPreviewAddress(project, interfaces, fetchStatus) {
  const filename = path.join(project, 'miniprogram/config.js')
  try {
    if (!fs.lstatSync(path.dirname(filename)).isDirectory() || !fs.lstatSync(filename).isFile()) return
    const { localAddress } = require('../miniprogram/lib/connection')
    const base = new URL(localAddress(require(filename).apiBase))
    if (base.hostname !== 'localhost' && !base.hostname.startsWith('127.')) return
    const hosts = phoneHostCandidates(interfaces())
    if (hosts.length !== 1) return
    base.hostname = hosts[0]
    const response = await fetchStatus(base.origin + '/api/status', {
      redirect: 'error', signal: AbortSignal.timeout(1000)
    })
    if (response.status !== 200) return
    const status = await response.json()
    if (status?.service !== 'nearby-meals' || typeof status.keyConfigured !== 'boolean') return
    fs.appendFileSync(filename, '\nmodule.exports.apiBase = ' + JSON.stringify(base.origin) + '\n')
  } catch {
    // 探测可选。保留原配置即可预览演示或从「连接设置」手动接入。
  }
}

async function preview({
  projectRoot = path.resolve(__dirname, '..'),
  outputDir = path.join(os.homedir(), 'Downloads', '附近吃啥预览'),
  cli = process.env.WECHAT_DEVTOOLS_CLI || defaultCli,
  interfaces = os.networkInterfaces,
  fetchStatus = fetch
} = {}) {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 })
  const outputFile = path.join(outputDir, qrName)
  // 只清理本命令的固定输出。即使本次凭证失效，也不会把上次的码交给用户。
  fs.rmSync(outputFile, { force: true })
  const config = readConfig(path.join(projectRoot, 'project.config.json'))
  const personal = readConfig(path.join(projectRoot, 'project.private.config.json'), true)
  const appid = personal?.appid ?? config?.appid
  if (typeof appid !== 'string' || !/^wx[a-z\d]{16}$/i.test(appid.trim())) {
    throw new Error('请将本人小程序或小程序测试号的 AppID 填入项目根目录 project.private.config.json 的顶层 appid 字段，再运行 npm run preview。')
  }

  const scratch = fs.mkdtempSync(path.join(outputDir, '.preview-'))
  try {
    const project = path.join(scratch, 'project')
    fs.mkdirSync(project)
    fs.cpSync(path.join(projectRoot, 'miniprogram'), path.join(project, 'miniprogram'), { recursive: true })
    fs.writeFileSync(path.join(project, 'project.config.json'), JSON.stringify({
      appid: appid.trim(), compileType: 'miniprogram', miniprogramRoot: 'miniprogram/',
      projectname: config.projectname || '附近吃啥', setting: config.setting || {}
    }))
    await setPreviewAddress(project, interfaces, fetchStatus)
    const pending = path.join(scratch, 'preview.png')
    const result = spawnSync(cli, [
      'preview', '--project', project, '--qr-format', 'image', '--qr-output', pending
    ], { encoding: 'utf8', timeout: 180000, maxBuffer: 2 * 1024 * 1024 })
    const diagnostic = (result.stderr || '') + '\n' + (result.stdout || '')
    // 此工具有时会输出 [error] 却以状态 0 退出。原始输出可能含二维码，不转发。
    if (result.error || result.status !== 0 || /\[error\]|INVALID_LOGIN|✖/i.test(diagnostic)) {
      throw new Error(cliFailure(result, diagnostic))
    }
    if (!fs.existsSync(pending) || !isPng(fs.readFileSync(pending))) {
      throw new Error('微信 CLI 未返回有效的 PNG 预览码。请在开发者工具确认登录、AppID 和预览权限，再重试。')
    }
    fs.chmodSync(pending, 0o600)
    fs.renameSync(pending, outputFile)
    return outputFile
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

if (require.main === module) {
  preview().then(file => {
    console.log('私人开发预览码已生成。用有权限的微信扫码，过期后重新运行 npm run preview。\n' + file)
  }).catch(error => {
    console.error('预览失败。' + error.message)
    process.exitCode = 1
  })
}

module.exports = { preview }
