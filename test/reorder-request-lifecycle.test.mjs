import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

// Exercise the real history component's handlers and effect cleanup. A delayed
// response deliberately ignores AbortSignal, as a response may already be buffered.
const source = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const component = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'MyOrderHistory')
const code = ts.transpileModule(component.getText(ast), { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText

function fixture() {
  const effects = [], copied = [], requests = []
  const row = { id: 'original', reference: 'ORIGINAL', quantity: 1, submittedAt: '2026-01-01' }
  const states = [[row], '', '', 0, null, 1, false, false, '', '']
  let finish
  const response = new Promise(resolve => { finish = resolve })
  const context = vm.createContext({
    React: { createElement: (type, props, ...children) => ({ type, props, children }) },
    useState: () => [states.shift(), () => {}], useRef: value => ({ current: value }),
    useEffect: effect => effects.push(effect), AbortController, Date, URLSearchParams,
    OrderDocuments: 'OrderDocuments',
    emptySalesOrderDraft: () => ({}), emptySalesLine: () => ({}), createId: () => 'new-line',
    fetchApi: async (url, options) => {
      if (!url.endsWith('/reorder')) return { status: 200, ok: true, json: async () => ({ ok: true, orders: [row] }) }
      requests.push(options)
      return response
    },
  })
  vm.runInContext(code, context)
  const tree = context.MyOrderHistory({ onReorder: draft => copied.push(draft) })
  const cleanup = effects[0]()
  const find = node => node?.type === 'button' && node.children.includes('Reorder') ? node
    : node?.children?.flat(Infinity).map(find).find(Boolean)
  const button = find(tree)
  assert.ok(button)
  const resolve = async () => {
    finish({ status: 200, ok: true, json: async () => ({ ok: true, draft: { notes: 'Old notes', lines: [{ title: 'Old bat' }] } }) })
    await new Promise(resolve => setImmediate(resolve))
  }
  return { click: () => button.props.onClick(), cleanup, resolve, copied, requests }
}

test('reorder loads once while its history view remains active', async () => {
  const f = fixture()
  f.click(); f.click()
  assert.equal(f.requests.length, 1, 'Rapid clicks must not start competing reorders')
  await f.resolve()
  assert.equal(f.copied.length, 1)
  assert.equal(f.copied[0].notes, 'Old notes')
  f.cleanup()
})

test('a delayed reorder cannot replace a form after leaving history or changing the history query', async () => {
  const f = fixture()
  f.click()
  f.cleanup()
  assert.equal(f.requests[0].signal.aborted, true)
  await f.resolve()
  assert.equal(f.copied.length, 0, 'Discard the old response even when the transport finishes after cancellation')
})
