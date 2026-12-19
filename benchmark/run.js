/**
 * Unless explicitly stated otherwise all files in this repository are licensed under the Apache-2.0 License.
 * This product includes software developed at Datadog (https://www.datadoghq.com/). Copyright 2026 Datadog, Inc.
 **/

'use strict'

/* eslint-disable no-console */

const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

function loadAddon (addonPath) {
  if (!addonPath) {
    return require('..')
  }
  const resolved = path.resolve(addonPath)
  const addon = require(resolved)
  const replace = require('../replace')(addon)
  return {
    createTransaction: addon.createTransaction,
    removeTransaction: addon.removeTransaction,
    setMaxTransactions: addon.setMaxTransactions,
    newTaintedString: addon.newTaintedString,
    newTaintedObject: addon.newTaintedObject,
    addSecureMarksToTaintedString: addon.addSecureMarksToTaintedString,
    isTainted: addon.isTainted,
    getRanges: addon.getRanges,
    concat: addon.concat,
    trim: addon.trim,
    trimEnd: addon.trimEnd,
    slice: addon.slice,
    substring: addon.substring,
    substr: addon.substr,
    replace,
    stringCase: addon.stringCase,
    arrayJoin: addon.arrayJoin
  }
}

function measureOp (name, iterations, warmup, fn) {
  for (let i = 0; i < warmup; i++) {
    fn(i)
  }
  const startCpu = process.cpuUsage()
  const startNs = process.hrtime.bigint()
  let sink = 0
  for (let i = 0; i < iterations; i++) {
    const res = fn(i)
    if (res) sink ^= res.length || 1
  }
  const elapsedNs = Number(process.hrtime.bigint() - startNs)
  const cpu = process.cpuUsage(startCpu)
  return {
    name,
    iterations,
    nsPerOp: elapsedNs / iterations,
    wallMs: elapsedNs / 1e6,
    cpuMs: (cpu.user + cpu.system) / 1e3,
    sink
  }
}

function runMicroSuite (TaintedUtils) {
  TaintedUtils.setMaxTransactions(16)
  const results = []

  // 1. createTransaction with 36-char UUID
  const uuids = Array.from({ length: 64 }, (_, i) =>
    `550e8400-e29b-41d4-a716-44665544${String(i).padStart(4, '0')}`
  )
  results.push(measureOp('createTransaction (UUID 36c)', 150000, 5000, (i) => {
    return TaintedUtils.createTransaction(uuids[i & 63])
  }))

  // Helper that resets transaction every 2048 ops so WeakMap stays below MAX_TAINTED_OBJECTS (4096)
  function runWithTxReset (name, iterations, warmup, setup, step) {
    let tx = TaintedUtils.createTransaction('tx-bench')
    let count = 0
    let state = setup(tx)
    const res = measureOp(name, iterations, warmup, (i) => {
      if (count >= 2048) {
        TaintedUtils.removeTransaction(tx)
        tx = TaintedUtils.createTransaction('tx-bench')
        state = setup(tx)
        count = 0
      }
      count++
      return step(tx, state, i)
    })
    TaintedUtils.removeTransaction(tx)
    return res
  }

  // 2. newTaintedString (1-char ASCII)
  results.push(runWithTxReset('newTaintedString (1c ASCII)', 100000, 4000, () => null, (tx) => {
    return TaintedUtils.newTaintedString(tx, 'a', 'p', 'REQUEST')
  }))

  // 3. newTaintedString (1-char UTF-16)
  results.push(runWithTxReset('newTaintedString (1c UTF-16)', 100000, 4000, () => null, (tx) => {
    return TaintedUtils.newTaintedString(tx, '佫', 'p', 'REQUEST')
  }))

  // 4. newTaintedString (short 5-char ASCII, len < 10)
  results.push(runWithTxReset('newTaintedString (5c ASCII)', 100000, 4000, () => null, (tx) => {
    return TaintedUtils.newTaintedString(tx, 'admin', 'user', 'REQUEST')
  }))

  // 5. newTaintedString (short 4-char UTF-16, len < 10)
  results.push(runWithTxReset('newTaintedString (4c UTF-16)', 100000, 4000, () => null, (tx) => {
    return TaintedUtils.newTaintedString(tx, '佫😂a', 'user', 'REQUEST')
  }))

  // 6. addSecureMarksToTaintedString (short 16c ASCII, clone)
  results.push(runWithTxReset(
    'addSecureMarks (16c ASCII clone)',
    100000,
    4000,
    (tx) => TaintedUtils.newTaintedString(tx, 'username_1234567', 'user', 'REQUEST'),
    (tx, tainted) => TaintedUtils.addSecureMarksToTaintedString(tx, tainted, 0b1, true)
  ))

  // 7. addSecureMarksToTaintedString (long 512c ASCII, clone)
  const longAscii = 'a'.repeat(512)
  results.push(runWithTxReset(
    'addSecureMarks (512c ASCII clone)',
    60000,
    2000,
    (tx) => TaintedUtils.newTaintedString(tx, longAscii, 'body', 'REQUEST'),
    (tx, tainted) => TaintedUtils.addSecureMarksToTaintedString(tx, tainted, 0b1, true)
  ))

  // 8. addSecureMarksToTaintedString (long 256c UTF-16, clone)
  const longUtf16 = '佫😂'.repeat(85) + 'a'
  results.push(runWithTxReset(
    'addSecureMarks (256c UTF-16 clone)',
    60000,
    2000,
    (tx) => TaintedUtils.newTaintedString(tx, longUtf16, 'body', 'REQUEST'),
    (tx, tainted) => TaintedUtils.addSecureMarksToTaintedString(tx, tainted, 0b1, true)
  ))

  // 9. slice producing 1-char tainted result
  results.push(runWithTxReset(
    'slice (1c result)',
    100000,
    4000,
    (tx) => TaintedUtils.newTaintedString(tx, 'abcdefghijkl', 'p', 'REQUEST'),
    (tx, tainted) => {
      const sliced = tainted.slice(0, 1)
      return TaintedUtils.slice(tx, sliced, tainted, 0, 1)
    }
  ))

  return results
}

function runMacroSuite (TaintedUtils) {
  TaintedUtils.setMaxTransactions(16)
  const totalRequests = 15000
  const warmupRequests = 1000
  const uuids = Array.from({ length: 64 }, (_, i) =>
    `7a9e6080-f3eb-d820-f007-c5edf69e${String(i).padStart(4, '0')}`
  )

  function runOneRequest (i) {
    const tx = TaintedUtils.createTransaction(uuids[i & 63])

    // Taint realistic HTTP request inputs (short params, single-char flags, headers, unicode)
    const flag = TaintedUtils.newTaintedString(tx, '1', 'active', 'REQUEST_QUERY')
    const user = TaintedUtils.newTaintedString(tx, 'admin', 'user', 'REQUEST_QUERY')
    const locale = TaintedUtils.newTaintedString(tx, 'café', 'locale', 'REQUEST_HEADER')
    const pathParam = TaintedUtils.newTaintedString(tx, '  /api/v1/users/profile  ', 'path', 'REQUEST_PATH')
    const body = TaintedUtils.newTaintedString(tx, 'SELECT * FROM accounts WHERE id=42', 'q', 'REQUEST_BODY')

    // Propagate through typical string ops
    const trimmed = TaintedUtils.trim(tx, pathParam.trim(), pathParam)
    const lower = TaintedUtils.stringCase(tx, user.toLowerCase(), user)
    const first = TaintedUtils.slice(tx, flag.slice(0, 1), flag, 0, 1)
    const joinedParts = [trimmed, lower, locale, first]
    const joined = TaintedUtils.arrayJoin(tx, joinedParts.join('/'), joinedParts, '/')
    const query = TaintedUtils.concat(tx, 'EXEC ' + body + ' -- ' + joined, 'EXEC ', body, ' -- ', joined)

    // Sanitize 2 values with secure marks
    const safeUser = TaintedUtils.addSecureMarksToTaintedString(tx, lower, 0b1, true)
    const safeQuery = TaintedUtils.addSecureMarksToTaintedString(tx, query, 0b10, true)

    // Sink checks
    const tainted = TaintedUtils.isTainted(tx, safeQuery, safeUser)
    const ranges = tainted ? TaintedUtils.getRanges(tx, safeQuery) : null

    TaintedUtils.removeTransaction(tx)
    return ranges ? ranges.length : 0
  }

  for (let i = 0; i < warmupRequests; i++) {
    runOneRequest(i)
  }

  const startCpu = process.cpuUsage()
  const startNs = process.hrtime.bigint()
  let sink = 0
  for (let i = 0; i < totalRequests; i++) {
    sink += runOneRequest(i)
  }
  const elapsedNs = Number(process.hrtime.bigint() - startNs)
  const cpu = process.cpuUsage(startCpu)
  const mem = process.memoryUsage()
  const rusage = process.resourceUsage()

  return {
    requests: totalRequests,
    reqPerSec: (totalRequests * 1e9) / elapsedNs,
    wallMs: elapsedNs / 1e6,
    cpuMs: (cpu.user + cpu.system) / 1e3,
    rssMb: mem.rss / (1024 * 1024),
    maxRssMb: rusage.maxRSS / 1024,
    sink
  }
}

function stats (values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid]
  return { median, min: sorted[0], max: sorted[sorted.length - 1] }
}

function signal (base, head) {
  if (head.max < base.min || head.min > base.max) return 'Clean'
  return 'Overlap (noise)'
}

function fmtDelta (baseVal, headVal) {
  const pct = ((headVal - baseVal) / baseVal) * 100
  const sign = pct >= 0 ? '+' : ''
  return `${sign}${pct.toFixed(2)}%`
}

function runCompare (basePath, headPath, trials) {
  const baseMicroRuns = []
  const headMicroRuns = []
  const baseMacroRuns = []
  const headMacroRuns = []

  // Balanced interleaved fresh-process trials: (A, B), (B, A), ...
  // Micro and macro suites run in separate processes so micro allocations do not pollute macro RSS.
  for (let t = 0; t < trials; t++) {
    const microOrder = t % 2 === 0
      ? [[basePath, baseMicroRuns], [headPath, headMicroRuns]]
      : [[headPath, headMicroRuns], [basePath, baseMicroRuns]]

    for (const [addonPath, bucket] of microOrder) {
      const out = execFileSync(
        process.execPath,
        [__filename, '--addon', addonPath, '--suite', 'micro', '--json'],
        { encoding: 'utf8' }
      )
      bucket.push(JSON.parse(out))
    }

    const macroOrder = t % 2 === 0
      ? [[basePath, baseMacroRuns], [headPath, headMacroRuns]]
      : [[headPath, headMacroRuns], [basePath, baseMacroRuns]]

    for (const [addonPath, bucket] of macroOrder) {
      const out = execFileSync(
        process.execPath,
        [__filename, '--addon', addonPath, '--suite', 'macro', '--json'],
        { encoding: 'utf8' }
      )
      bucket.push(JSON.parse(out))
    }
  }

  const baseSize = fs.statSync(basePath).size
  const headSize = fs.statSync(headPath).size

  console.log(
    `\nEnvironment: Node ${process.version} (${process.platform}/${process.arch}), ` +
    `${trials} interleaved fresh-process trials`
  )
  console.log(`Binary size: ${baseSize} B -> ${headSize} B (${fmtDelta(baseSize, headSize)}, ${headSize - baseSize} B)`)

  console.log('\n### Micro Benchmarks (ns/op — lower is better)')
  console.log('| Benchmark | Base median [min..max] | Head median [min..max] | Delta | Signal |')
  console.log('|---|---:|---:|---:|---|')

  const microNames = baseMicroRuns[0].micro.map((m) => m.name)
  for (let i = 0; i < microNames.length; i++) {
    const b = stats(baseMicroRuns.map((r) => r.micro[i].nsPerOp))
    const h = stats(headMicroRuns.map((r) => r.micro[i].nsPerOp))
    console.log(
      `| ${microNames[i]} | ${b.median.toFixed(1)} ns [${b.min.toFixed(1)}..${b.max.toFixed(1)}] ` +
      `| ${h.median.toFixed(1)} ns [${h.min.toFixed(1)}..${h.max.toFixed(1)}] ` +
      `| ${fmtDelta(b.median, h.median)} | ${signal(b, h)} |`
    )
  }

  const baseMicroCpu = stats(baseMicroRuns.map((r) => r.micro.reduce((a, m) => a + m.cpuMs, 0)))
  const headMicroCpu = stats(headMicroRuns.map((r) => r.micro.reduce((a, m) => a + m.cpuMs, 0)))
  const bCpu = `${baseMicroCpu.median.toFixed(1)} ms ` +
    `[${baseMicroCpu.min.toFixed(1)}..${baseMicroCpu.max.toFixed(1)}]`
  const hCpu = `${headMicroCpu.median.toFixed(1)} ms ` +
    `[${headMicroCpu.min.toFixed(1)}..${headMicroCpu.max.toFixed(1)}]`
  console.log(
    `| **Combined micro CPU** | ${bCpu} | ${hCpu} ` +
    `| ${fmtDelta(baseMicroCpu.median, headMicroCpu.median)} | ${signal(baseMicroCpu, headMicroCpu)} |`
  )

  const baseMicroRss = stats(baseMicroRuns.map((r) => r.maxRssMb))
  const headMicroRss = stats(headMicroRuns.map((r) => r.maxRssMb))
  const bMicroRss = `${baseMicroRss.median.toFixed(2)} MB ` +
    `[${baseMicroRss.min.toFixed(2)}..${baseMicroRss.max.toFixed(2)}]`
  const hMicroRss = `${headMicroRss.median.toFixed(2)} MB ` +
    `[${headMicroRss.min.toFixed(2)}..${headMicroRss.max.toFixed(2)}]`
  console.log(
    `| **Micro peak maxRSS** | ${bMicroRss} | ${hMicroRss} ` +
    `| ${fmtDelta(baseMicroRss.median, headMicroRss.median)} | ${signal(baseMicroRss, headMicroRss)} |`
  )

  console.log('\n### Macro Benchmark (15,000 simulated IAST HTTP request lifecycles)')
  console.log('| Metric | Base median [min..max] | Head median [min..max] | Delta | Signal |')
  console.log('|---|---:|---:|---:|---|')

  const macroMetrics = [
    ['Throughput (req/s)', (r) => r.macro.reqPerSec, (v) => `${v.toFixed(0)}`],
    ['Wall time (ms)', (r) => r.macro.wallMs, (v) => `${v.toFixed(1)} ms`],
    ['CPU user+sys (ms)', (r) => r.macro.cpuMs, (v) => `${v.toFixed(1)} ms`],
    ['Steady RSS (MB)', (r) => r.macro.rssMb, (v) => `${v.toFixed(2)} MB`],
    ['Peak maxRSS (MB)', (r) => r.macro.maxRssMb, (v) => `${v.toFixed(2)} MB`]
  ]

  for (const [label, extract, fmt] of macroMetrics) {
    const b = stats(baseMacroRuns.map(extract))
    const h = stats(headMacroRuns.map(extract))
    console.log(
      `| ${label} | ${fmt(b.median)} [${fmt(b.min)}..${fmt(b.max)}] ` +
      `| ${fmt(h.median)} [${fmt(h.min)}..${fmt(h.max)}] ` +
      `| ${fmtDelta(b.median, h.median)} | ${signal(b, h)} |`
    )
  }
}

function main () {
  const args = process.argv.slice(2)
  const compareIdx = args.indexOf('--compare')
  if (compareIdx !== -1) {
    const basePath = args[compareIdx + 1]
    const headPath = args[compareIdx + 2]
    const trialsIdx = args.indexOf('--trials')
    const trials = trialsIdx !== -1 ? Number(args[trialsIdx + 1]) : 7
    if (!basePath || !headPath) {
      console.error('Usage: node benchmark/run.js --compare <base.node> <head.node> [--trials 7]')
      process.exit(1)
    }
    runCompare(basePath, headPath, trials)
    return
  }

  const addonIdx = args.indexOf('--addon')
  const addonPath = addonIdx !== -1 ? args[addonIdx + 1] : null
  const suiteIdx = args.indexOf('--suite')
  const suite = suiteIdx !== -1 ? args[suiteIdx + 1] : 'all'
  const jsonOutput = args.includes('--json')

  const TaintedUtils = loadAddon(addonPath)
  const payload = {}
  if (suite === 'all' || suite === 'micro') {
    payload.micro = runMicroSuite(TaintedUtils)
  }
  if (suite === 'all' || suite === 'macro') {
    payload.macro = runMacroSuite(TaintedUtils)
  }
  payload.maxRssMb = process.resourceUsage().maxRSS / 1024

  if (jsonOutput) {
    process.stdout.write(JSON.stringify(payload))
    return
  }

  console.log(`Node ${process.version} (${process.platform}/${process.arch})`)
  if (payload.micro) {
    for (const m of payload.micro) {
      console.log(`${m.name.padEnd(36)} ${m.nsPerOp.toFixed(1).padStart(8)} ns/op  (${m.cpuMs.toFixed(1)} ms CPU)`)
    }
  }
  if (payload.macro) {
    const { macro } = payload
    console.log(
      `\nMacro (${macro.requests} reqs): ${macro.reqPerSec.toFixed(0)} req/s, ` +
      `${macro.wallMs.toFixed(1)} ms wall, ${macro.cpuMs.toFixed(1)} ms CPU, ${macro.maxRssMb.toFixed(2)} MB maxRSS`
    )
  }
}

main()
