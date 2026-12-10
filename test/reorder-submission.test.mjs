import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

// Use the production submission route, payload preparation, Shopify input builders,
// job mappings, notification formatter and reorder reader. Only external services
// are replaced; no test can create a real order or send an email.
const serverUrl = new URL('../server/index.mjs', import.meta.url)
const source = fs.readFileSync(serverUrl, 'utf8')
const ast = ts.createSourceFile('server.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
const modules = {}
for (const statement of ast.statements) {
  if (ts.isImportDeclaration(statement) && statement.moduleSpecifier.text.startsWith('.')) {
    Object.assign(modules, await import(new URL(statement.moduleSpecifier.text, serverUrl)))
  }
}
const route = ast.statements.find(n => ts.isExpressionStatement(n) && ts.isCallExpression(n.expression) &&
  n.expression.expression.getText(ast) === 'app.post' && n.expression.arguments[0]?.text === '/api/sales-orders')
const clone = value => JSON.parse(JSON.stringify(value))
const owner = { name: 'Shane Telfer', email: 'shane@trinitybats.com' }
const original = {
  playerName: 'Reorder Test', payerEmail: 'test@example.com', playerPhone: '3035550100',
  shippingAddress1: '123 Test St', shippingCity: 'Denver', shippingProvinceCode: 'CO', shippingZip: '80202', shippingCountryCode: 'US',
  requiresShipping: false, salesRep: owner.name, salesRepEmail: owner.email, sendInvoice: false,
  notes: 'OLD PRIVATE NOTES', lines: [
    { itemType: 'bat', title: 'OLD MODEL', quantity: 2, unitPrice: '155', notes: 'OLD LINE NOTES', engraving: 'OLD ENGRAVING' },
    { itemType: 'misc', title: 'REMOVED ITEM', quantity: 1, unitPrice: '20' },
  ],
}

for (const createDraftOrder of [true, false]) {
  for (const notes of ['NEW PRIVATE NOTES\nSecond line', '']) {
    test(`${createDraftOrder ? 'draft' : 'direct'} reorder persists edited lines and ${notes ? 'replaced' : 'cleared'} notes through reopening`, async () => {
      const stored = new Map(), inputs = [], notifications = []
      const context = vm.createContext({
        ...modules, path, URL, Buffer, structuredClone, console, Date,
        shopDomain: 'test.myshopify.com', adminToken: 'test-only', draftInvoiceHost: 'test.myshopify.com',
        shopCurrencyCode: 'USD', rushProductionSurchargeAmount: '50.00', permanentOrderReferencesEnabled: true,
        internalOrderNotificationEmails: [], salesPortalTeamMembers: [owner], salesPortalTeamByEmail: new Map([[owner.email, owner]]),
      })
      vm.runInContext(ast.statements.filter(ts.isFunctionDeclaration).map(n => n.getText(ast)).join('\n'), context)
      const sourceJobs = context.mapDraftOrderToJobs({ id: 'gid://shopify/DraftOrder/1', name: '#OLD', lineItems: { nodes: [] } }, original, 'old-intake', false)
      const originalJson = JSON.stringify(sourceJobs)
      const { draft } = modules.buildReorderDraft(modules.groupSubmittedOrders(sourceJobs)[0], null, owner)
      draft.notes = notes
      draft.createDraftOrder = createDraftOrder
      draft.lines = [{ ...draft.lines[0], title: 'NEW MODEL', quantity: 5, unitPrice: '139', notes: 'NEW LINE NOTES', engraving: '' },
        { itemType: 'misc', title: 'ADDED ITEM', quantity: 3, unitPrice: '7' }]
      const savedDraft = { id: 'gid://shopify/DraftOrder/2', name: '#NEW', lineItems: { nodes: [] } }
      Object.assign(context, {
        hasAuthenticatedSalesOrderAccess: async () => true, validateOrderAttachmentUploadReceipt: () => '',
        calculateSalesOrderTax: async () => ({}), shopifyGraphQL: async () => { throw new Error('Unexpected external call') },
        createPlainId: () => 'new-intake', ensureDefinitions: async () => {},
        createDraftOrder: async input => { inputs.push(clone(input)); return savedDraft },
        createTaxCalculatedPendingOrder: async input => {
          inputs.push(clone(input))
          return { sourceDraft: savedDraft, order: { id: 'gid://shopify/Order/2', name: '#NEW',
            customAttributes: input.customAttributes, lineItems: { nodes: input.lineItems.map((line,i) => ({
              id: `gid://shopify/LineItem/${i+1}`, title: line.title, quantity: line.quantity, customAttributes: line.customAttributes,
            })) } } }
        },
        trySendDraftOrderPayerInvoice: async () => ({ recipients: [], error: '' }),
        trySendCompletedOrderInvoice: async () => ({ sent: false, error: '' }),
        attachOrderJobsToPlayerProfiles: async jobs => jobs,
        rememberOrderJobContacts: async () => ({ players: [], billingContacts: [] }),
        resourceConfigs: { orderJobs: {} }, upsertRecord: async (_, job) => stored.set(job.id, clone(job)),
        syncOrderJobMetafields: async () => {},
        trySendInternalOrderCopyNotification: async args => { notifications.push(context.buildInternalOrderCopyMessage(args)); return { recipients: [], error: '' } },
        tryRecordSubmittedAttachmentNotification: async ({ jobs }) => ({ jobs, tracked: false, error: '' }),
        createDraftInvoiceSendToken: () => 'test-only', invoiceSendTokenMaxAgeMs: 1000,
      })
      const handler = vm.runInContext(`(${route.expression.arguments.at(-1).getText(ast)})`, context)
      let status = 200, body
      const res = { status(value) { status = value; return this }, json(value) { body = value } }
      await handler({ body: draft, salesPortalSession: { ...owner, role: 'sales' } }, res)
      assert.equal(status, 200, body?.message)
      assert.equal(body.ok, true)
      assert.equal(inputs.length, 1)
      assert.equal(inputs[0].lineItems.length, 2)
      assert.deepEqual(inputs[0].lineItems.map(line => line.quantity), [5, 3])
      assert.doesNotMatch(JSON.stringify(inputs), /OLD MODEL|REMOVED ITEM|OLD LINE NOTES|OLD ENGRAVING|PRIVATE NOTES/)
      const jobs = [...stored.values()]
      assert.equal(jobs.length, 2)
      for (const job of jobs) { assert.equal(job.intakeId, 'new-intake'); assert.equal(job.internalNotes, notes) }
      assert.doesNotMatch(JSON.stringify(jobs), /OLD PRIVATE NOTES|OLD MODEL|REMOVED ITEM|OLD LINE NOTES|OLD ENGRAVING/)
      assert.match(notifications[0], /NEW LINE NOTES/)
      if (notes) assert.ok(notifications[0].includes(notes))
      assert.doesNotMatch(notifications[0], /OLD PRIVATE NOTES|OLD MODEL|REMOVED ITEM|OLD LINE NOTES|OLD ENGRAVING/)
      const print = modules.buildProductionDocument(jobs, 'detail')
      assert.doesNotMatch(print, /OLD PRIVATE NOTES|OLD MODEL|REMOVED ITEM|OLD LINE NOTES|OLD ENGRAVING/)
      if (notes) assert.ok(print.includes(notes))
      const reopened = modules.buildReorderDraft(modules.groupSubmittedOrders(jobs)[0], null, owner).draft
      assert.equal(reopened.notes, notes)
      assert.deepEqual(reopened.lines.map(line => [line.title, line.quantity, line.notes, line.engraving]),
        [['NEW MODEL', 5, 'NEW LINE NOTES', ''], ['ADDED ITEM', 3, '', '']])
      assert.equal(JSON.stringify(sourceJobs), originalJson, 'The original order must be unchanged')
    })
  }
}
