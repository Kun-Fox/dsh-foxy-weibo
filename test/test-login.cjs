const assert = require('node:assert/strict')

// 扫码登录必须在 login.php 之后逐个访问 crossDomainUrlList，并用 weibo.com
// 自己的接口确认会话有效；否则会存下「看着有 SUB/SUBP、实际到处 ok:-100」的死 cookie。

function jsonp(obj) {
  return `STK_1(${JSON.stringify(obj)})`
}

function makeFetch({ configOk = 0, visited = [] } = {}) {
  return async (url, options = {}) => {
    const target = String(url)
    if (target.includes('/sso/qrcode/check')) {
      return new Response(jsonp({ retcode: 20000000, data: { alt: 'ALT-1' } }), {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    }
    if (target.includes('/sso/login.php')) {
      const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' })
      headers.append('set-cookie', 'SUB=SUB-FAKE; path=/; domain=.weibo.com')
      headers.append('set-cookie', 'SUBP=SUBP-FAKE; path=/; domain=.weibo.com')
      return new Response(
        JSON.stringify({
          retcode: 0,
          uid: '7744351618',
          crossDomainUrlList: [
            'https://passport.weibo.com/wbsso/login?ticket=ST-1',
            'https://passport.weibo.cn/sso/crossdomain?action=login',
          ],
        }),
        { status: 200, headers },
      )
    }
    if (target.startsWith('https://passport.')) {
      visited.push(target)
      return new Response('ok', { status: 200 })
    }
    if (target.includes('weibo.com/ajax/config')) {
      return new Response(JSON.stringify({ ok: configOk }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (target.includes('m.weibo.cn/api/config')) {
      return new Response(JSON.stringify({ data: { uid: '7744351618', screen_name: 'Foxy' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
}

async function main() {
  const { loginPoll } = await import('../lib/login.js')
  const realFetch = globalThis.fetch

  try {
    const visited = []
    globalThis.fetch = makeFetch({ configOk: 0, visited })
    const result = await loginPoll('QRID-1')
    assert.equal(result.state, 'ok')
    assert.ok(result.cookie.includes('SUB='), 'cookie should carry SUB')
    assert.equal(result.account.screenName, 'Foxy')
    assert.equal(visited.length, 2, 'every crossDomainUrlList entry must be visited')

    // 会话无效时必须报错，而不是把死 cookie 存进设置
    globalThis.fetch = makeFetch({ configOk: -100 })
    await assert.rejects(() => loginPoll('QRID-2'), /未建立有效会话/)
  } finally {
    globalThis.fetch = realFetch
  }

  console.log('foxy-weibo login tests passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
