import * as fs from 'fs'
import * as path from 'path'

import { MATRIX_CASES, PERF_GATE_MS, runPathMatrix } from './pathMatrix'

const report = runPathMatrix(MATRIX_CASES)

console.log(report.text)

const reportPath = path.join(process.cwd(), 'artifacts', 'path-matrix-report.txt')
fs.mkdirSync(path.dirname(reportPath), { recursive: true })
fs.writeFileSync(reportPath, report.text + '\n', 'utf8')
console.log(`\n[report] written to ${reportPath}`)

const passed =
  report.segmentMismatchCases === 0 &&
  report.falsePositives === 0 &&
  report.pathGroundTruthFailures === 0 &&
  report.unionCoverageFailures === 0 &&
  report.crossSegmentFailures === 0 &&
  report.intersectionFrameFailures === 0 &&
  report.p99Ms < PERF_GATE_MS

if (!passed) {
  console.error('[matrix] FAILED')
  process.exit(1)
}
console.log('[matrix] PASS: 3000/3000 segment parity, candidate attribution and P99 gate')
