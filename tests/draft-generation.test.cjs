const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Load TypeScript without a separate test runner or a live model connection.
function loadTs(relativePath, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(
    name => {
      if (name in dependencies) return dependencies[name]
      throw new Error(`Unexpected dependency: ${name}`)
    }, module, module.exports,
  )
  return module.exports
}

const generation = loadTs('lib/draft-generation.ts')
const prompts = loadTs('lib/prompts.ts')
const essay = count => Array.from({ length: count }, (_, i) => `Experience ${i + 1} taught me a specific skill.`).join('\n\n')

test('normalizes Windows line endings, blank lines with spaces, and wrapped lines', () => {
  assert.deepEqual(generation.splitDraftParagraphs('  First\r\nwrapped.\r\n \t\r\nSecond.\r\n\r\n'), ['First wrapped.', 'Second.'])
  assert.deepEqual(generation.splitDraftParagraphs(' \n\n '), [])
})

test('accepts matching paragraphs without an extra model call', async () => {
  let calls = 0
  const result = await generation.generateValidatedDraft('system', 'framework', 5, async () => {
    calls++
    return essay(5)
  })
  assert.equal(result, essay(5))
  assert.equal(calls, 1)
})

for (const initialCount of [6, 4, 0]) {
  test(`repairs ${initialCount} paragraphs to match a five-item framework`, async () => {
    const requests = []
    const result = await generation.generateValidatedDraft('system', 'original framework and facts', 5, async (system, prompt) => {
      requests.push(prompt)
      return essay(requests.length === 1 ? initialCount : 5)
    })
    assert.equal(result, essay(5))
    assert.equal(requests.length, 2)
    assert.match(requests[1], /exactly 5/)
    assert.match(requests[1], /original framework and facts/)
    assert.match(requests[1], /<previous_draft>/)
  })
}

test('rejects persistent mismatch instead of returning an invalid draft', async () => {
  let calls = 0
  await assert.rejects(generation.generateValidatedDraft('system', 'framework', 5, async () => {
    calls++
    return essay(6)
  }), /自动纠正未成功/)
  assert.equal(calls, 2)
})

test('propagates model failures without returning partial text', async () => {
  await assert.rejects(generation.generateValidatedDraft('system', 'framework', 5, async () => {
    throw new Error('Model unavailable')
  }), /Model unavailable/)
})

function draftRoute(generate) {
  return loadTs('app/api/draft/route.ts', {
    '@/lib/deepseek': { callDeepSeek: generate },
    '@/lib/draft-generation': generation,
    '@/lib/prompts': prompts,
  })
}

function request(sections) {
  return new Request('http://localhost/api/draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summaries: { academic: 'Studied engineering.' }, essayType: 'SOP', wordLimit: '500',
      framework: sections.map(section => ({ section, purpose: 'Explain preparation', keyPoints: ['Real evidence'], suggestedContent: 'Applicant experience' })),
    }),
  })
}

test('API repairs the five-framework/six-draft regression before responding', async () => {
  let calls = 0
  const route = draftRoute(async (system, prompt) => {
    calls++
    assert.match(prompt, /Paragraph 5 of 5: Goals/)
    assert.match(prompt, /Word limit: 500/)
    assert.match(system, /exactly one paragraph per framework item/)
    return essay(calls === 1 ? 6 : 5)
  })
  const response = await route.POST(request(['Opening', 'Academic', 'Research', 'Fit', 'Goals']))
  assert.equal(response.status, 200)
  assert.equal(await response.text(), essay(5))
  assert.equal(calls, 2)
})

test('API uses the selected count and order instead of hardcoding five paragraphs', async () => {
  const route = draftRoute(async (_system, prompt) => {
    assert.match(prompt, /exactly 3 non-empty paragraphs/)
    assert.match(prompt, /Paragraph 1 of 3: Research/)
    assert.match(prompt, /Paragraph 2 of 3: Academic/)
    return essay(3)
  })
  const response = await route.POST(request(['Research', 'Academic', 'Goals']))
  assert.equal(response.status, 200)
  assert.equal(await response.text(), essay(3))
})

test('API rejects an empty framework without calling the model', async () => {
  const route = draftRoute(async () => assert.fail('Model should not be called'))
  const response = await route.POST(request([]))
  assert.equal(response.status, 400)
})

test('API returns an error when correction still does not match the framework', async () => {
  const route = draftRoute(async () => essay(6))
  const response = await route.POST(request(['Opening', 'Academic', 'Research', 'Fit', 'Goals']))
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /需要 5 段，实际 6 段/)
})
