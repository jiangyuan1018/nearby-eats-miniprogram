const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { phoneHostCandidates } = require('../server')

const defaultCli = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli'
const qrName = '附近吃啥-开发预览.png'
const missingAppId = /(?:\b(?:errcode|err_code|error\s*code|code)\b|错误码|\[error\])["']?\s*[:=：]?\s*["']?41002\b|\bappid\s+(?:is\s+)?missing\b/i

function readConfig(filename, optional = false) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'))
  } catch (error) {
    if (optional && error.code === 'ENOENT') return {}
    throw new Error('无法读取 ' + path.basename(filename) + '，请确认文件存在且是有效的 JSON。')
  }
}

function cliFailure(result, diagnostic, project) {
  if (result.error?.code === 'ETIMEDOUT') {
    return '等待微信生成预览超时。请在微信开发者工具导入这个专用目录，如有提示请选择「信任并运行」，编译后再次运行 npm run preview。\n' + project
  }
  if (result.error?.code === 'ENOENT' || result.error?.code === 'EACCES') {
    return '未能启动微信开发者工具 CLI。请在 Mac 的「应用程序」安装官方开发者工具；安装位置不同可用 WECHAT_DEVTOOLS_CLI 指定其 cli 文件。'
  }
  if (/INVALID_LOGIN|access_token expired|未登录|请先登录/i.test(diagnostic)) {
    return '微信预览服务未接受当前登录凭证。请在开发者工具「微信开发者工具 → 切换账号」用本人微信扫码登录，确认有该 AppID 的开发权限后再运行 npm run preview。'
  }
  if (missingAppId.test(diagnostic)) {
    return '微信预览服务未收到 AppID。请用开发者工具打开下方的专用预览项目，确认项目根目录 project.config.json 的顶层 appid 是本人的小程序 AppID。需要更正时，修改源码项目的 project.private.config.json，再运行 npm run preview。\n' + project
  }
  if (/invalid appid|无效.{0,4}appid|无.{0,5}开发权限|非.{0,5}开发者|not a developer|40013/i.test(diagnostic)) {
    return '微信未接受此 AppID 或当前账号的权限。请核对本机 project.private.config.json 的 appid，并用有开发权限的微信登录后重试。'
  }
  if (/服务端口|service port|CLI\/HTTP/i.test(diagnostic)) {
    return '请在微信开发者工具「设置 → 安全设置」开启服务端口，再运行 npm run preview。'
  }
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

function previewPng(file) {
  const bytes = fs.existsSync(file) && fs.readFileSync(file)
  if (bytes && isPng(bytes)) return file
  // 微信开发者工具的 image 输出也可能是 JPEG，与 --qr-output 的文件扩展名无关。
  if (!bytes || bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) {
    throw new Error('微信 CLI 未返回有效的 PNG 或 JPEG 预览图，请重新运行预览。')
  }
  const output = path.join(path.dirname(file), 'converted.png')
  const result = spawnSync('/usr/bin/sips', ['-s', 'format', 'png', file, '--out', output], {
    timeout: 15000, stdio: 'ignore'
  })
  if (result.status !== 0 || !fs.existsSync(output) || !isPng(fs.readFileSync(output))) {
    throw new Error('微信返回的 JPEG 未能转换为 PNG。可在微信开发者工具的私人预览项目中点「预览」扫码。')
  }
  return output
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

function lockProject(project) {
  const lock = project + '.lock'
  if (process.platform === 'darwin') {
    // macOS 自带 shlock，在进程被强制退出后也能识别并替换失效的 PID 锁。
    const result = spawnSync('/usr/bin/shlock', ['-p', String(process.pid), '-f', lock], { encoding: 'utf8' })
    if (result.error) throw result.error
    if (result.status === 0) return lock
  } else {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
      return lock
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw new Error('私人预览项目正在使用中。请等当前命令结束后再试。若之前的进程已退出，可检查锁文件 ' + lock)
}

async function preview({
  projectRoot = path.resolve(__dirname, '..'),
  outputDir = path.join(os.homedir(), 'Downloads', '附近吃啥预览'),
  project = path.join(os.homedir(), 'Library', 'Application Support', '附近吃啥', '私人预览项目'),
  cli = process.env.WECHAT_DEVTOOLS_CLI || defaultCli,
  interfaces = os.networkInterfaces,
  fetchStatus = fetch,
  timeout = 180000
} = {}) {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 })
  const outputFile = path.join(outputDir, qrName)
  fs.mkdirSync(project, { recursive: true, mode: 0o700 })
  const sourceRoot = fs.realpathSync(projectRoot)
  project = fs.realpathSync(project)
  if (project === sourceRoot || project.startsWith(sourceRoot + path.sep) || sourceRoot.startsWith(project + path.sep)) {
    throw new Error('预览目录必须与源码仓库相互独立。')
  }
  const lock = lockProject(project)
  let staging
  let qrDir
  try {
    // 同时发起的另一条命令不能清理正在生成或刚生成的码。
    fs.rmSync(outputFile, { force: true })
    const config = readConfig(path.join(projectRoot, 'project.config.json'))
    const personal = readConfig(path.join(projectRoot, 'project.private.config.json'), true)
    const appid = personal?.appid ?? config?.appid
    if (typeof appid !== 'string' || !/^wx[a-z\d]{16}$/i.test(appid.trim())) {
      throw new Error('请将本人小程序或小程序测试号的 AppID 填入项目根目录 project.private.config.json 的顶层 appid 字段，再运行 npm run preview。')
    }

    staging = fs.mkdtempSync(path.join(path.dirname(project), '.nearby-client-'))
    fs.cpSync(path.join(projectRoot, 'miniprogram'), path.join(staging, 'miniprogram'), { recursive: true })
    fs.writeFileSync(path.join(staging, 'project.config.json'), JSON.stringify({
      appid: appid.trim(), compileType: 'miniprogram', miniprogramRoot: 'miniprogram/',
      projectname: (config.projectname || '附近吃啥') + '（手机预览）', setting: config.setting || {}
    }))
    await setPreviewAddress(staging, interfaces, fetchStatus)
    // 先备好完整新包，再只替换专用目录中的两项生成物，保留 IDE 状态和其他文件。
    const client = path.join(project, 'miniprogram')
    const previous = path.join(staging, 'previous')
    if (fs.existsSync(client)) fs.renameSync(client, previous)
    try {
      fs.renameSync(path.join(staging, 'miniprogram'), client)
    } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, client)
      throw error
    }
    fs.renameSync(path.join(staging, 'project.config.json'), path.join(project, 'project.config.json'))

    qrDir = fs.mkdtempSync(path.join(outputDir, '.preview-'))
    const pending = path.join(qrDir, 'preview.png')
    const result = spawnSync(cli, [
      'preview', '--project', project, '--qr-format', 'image', '--qr-output', pending
    ], { encoding: 'utf8', timeout, maxBuffer: 2 * 1024 * 1024 })
    const diagnostic = (result.stderr || '') + '\n' + (result.stdout || '')
    // 此工具有时报告微信接口错误却以状态 0 退出。原始输出可能含账号信息和二维码。
    if (result.error || result.status !== 0 || /\[error\]|INVALID_LOGIN|✖/i.test(diagnostic) || missingAppId.test(diagnostic)) {
      throw new Error(cliFailure(result, diagnostic, project))
    }
    const image = previewPng(pending)
    fs.chmodSync(image, 0o600)
    fs.renameSync(image, outputFile)
    return outputFile
  } finally {
    try {
      if (qrDir) fs.rmSync(qrDir, { recursive: true, force: true })
      if (staging) fs.rmSync(staging, { recursive: true, force: true })
    } finally {
      fs.unlinkSync(lock)
    }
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
