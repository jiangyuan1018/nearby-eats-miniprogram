const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { phoneHost } = require('../index')

const ipv4 = (address, internal = false) => ({ address, internal, family: 'IPv4' })

test('手机模式优先选无线私网地址，允许指定本机的其他私网网卡', () => {
  const interfaces = {
    VPN: [ipv4('10.0.0.1')],
    Ethernet: [ipv4('172.16.0.2')],
    lo0: [ipv4('127.0.0.1', true)],
    'Wi-Fi': [{ family: 'IPv6', address: '::1', internal: true }, ipv4('192.168.2.5')]
  }
  for (const host of [undefined, '127.0.0.1', '0.0.0.0', '192.168.99.5']) {
    assert.equal(phoneHost(interfaces, host), '192.168.2.5')
  }
  assert.equal(phoneHost(interfaces, '172.16.0.2'), '172.16.0.2')
  assert.equal(phoneHost({ Docker: [ipv4('10.0.0.5')], en0: [ipv4('192.168.1.2')] }), '192.168.1.2')
})

test('回环、公网及 IPv6 地址不会被当作手机的 IPv4 服务地址', () => {
  const unsuitable = {
    en0: [ipv4('172.32.0.2'), ipv4('192.167.8.2'), ipv4('10.0.0.1', true)],
    en1: [{ family: 'IPv6', internal: false, address: 'fd00::1' }]
  }
  assert.throws(() => phoneHost(unsuitable), /同一 Wi-Fi/)
  assert.throws(() => phoneHost({}), /同一 Wi-Fi/)
})

test('手机模式自动排除常见 VPN 和容器网卡，仍可指定实际存在的私网地址', () => {
  const virtual = {
    utun3: [ipv4('10.8.0.2')],
    docker0: [ipv4('172.17.0.1')],
    'vEthernet (WSL)': [ipv4('172.26.64.1')],
    'br-aabbcc001122': [ipv4('172.19.0.1')]
  }
  for (const [name, entries] of Object.entries(virtual)) {
    assert.throws(() => phoneHost({ [name]: entries }), /同一 Wi-Fi/)
  }
  assert.equal(phoneHost(virtual, '10.8.0.2'), '10.8.0.2')
  assert.equal(phoneHost({ ...virtual, lan0: [ipv4('192.168.10.5')] }), '192.168.10.5')
})

test('无效端口在监听前返回可操作的配置错误', () => {
  for (const port of ['abc', '65536', '0']) {
    const result = spawnSync(process.execPath, [require.resolve('../index')], {
      env: { ...process.env, PORT: port, HOST: '127.0.0.1', TENCENT_MAP_KEY: '' },
      encoding: 'utf8',
      timeout: 4000
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /PORT.*65535/)
  }
})
