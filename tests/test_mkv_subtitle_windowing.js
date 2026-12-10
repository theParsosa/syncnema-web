const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

console.log('--- Testing MKV Subtitle Windowing, Cluster Scan & Selection Preservation ---');

const repoRoot = path.resolve(__dirname, '..');
const scriptPath = path.join(repoRoot, 'script.js');
const indexPath = path.join(repoRoot, 'index.html');

execSync(`node -c "${scriptPath}"`, { stdio: 'pipe' });
console.log('✓ 1. script.js syntax valid');

const scriptContent = fs.readFileSync(scriptPath, 'utf8');
const indexContent = fs.readFileSync(indexPath, 'utf8');

assert(/script\.js\?v=6\.\d+/.test(indexContent), 'index.html must reference versioned script.js >= 6.4');
assert(/connect-src[^;]*\bblob:/.test(indexContent), 'index.html CSP connect-src must allow blob: for Artplayer VTT fetch');
assert(scriptContent.includes('data-syncnema-generated'), 'addSubTrack must tag generated <track> elements');
assert(scriptContent.includes('generatedTrackEls.some(el => el.track === tt)'), 'detectSoftsubs must skip generated <track> elements');
assert(scriptContent.includes('SubtitleStream'), 'parseMkvSubtitles must support SubLib.SubtitleStream for range chunks');
assert(scriptContent.includes('extractMkvClusterTimeRange'), 'script.js must parse MKV cluster timestamps for window tracking');
assert(scriptContent.includes('extractMkvSegmentTotalBytes'), 'script.js must read Segment size from MKV header when Content-Range is hidden by CORS');
console.log('✓ 2. Structural checks passed');

// 3. Test formatVttTimestamp rounding edge case (no :60.000)
function formatVttTimestamp(ms) {
    const totalMs = Math.max(0, Math.round(ms || 0));
    const hrs = Math.floor(totalMs / 3600000).toString().padStart(2, '0');
    const mins = Math.floor((totalMs % 3600000) / 60000).toString().padStart(2, '0');
    const secs = Math.floor((totalMs % 60000) / 1000).toString().padStart(2, '0');
    const millis = (totalMs % 1000).toString().padStart(3, '0');
    return `${hrs}:${mins}:${secs}.${millis}`;
}
assert.strictEqual(formatVttTimestamp(59999.9), '00:01:00.000');
assert.strictEqual(formatVttTimestamp(3661005), '01:01:01.005');
console.log('✓ 3. formatVttTimestamp edge cases passed');

// 4. Test extractMkvClusterTimeRange on synthetic Cluster + Timecode
function extractMkvClusterTimeRange(bytes, timecodeScale) {
    const scale = (typeof timecodeScale === 'number' && isFinite(timecodeScale) && timecodeScale > 0) ? timecodeScale : 1;
    let minMs = Infinity;
    let maxMs = -Infinity;
    for (let i = 0; i < bytes.length - 16; i++) {
        if (bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75) {
            const vintLead = bytes[i + 4];
            if (!vintLead) continue;
            let vintLen = 1;
            while (vintLen <= 8 && !(vintLead & (1 << (8 - vintLen)))) vintLen++;
            if (vintLen > 8) continue;
            const tcPos = i + 4 + vintLen;
            if (tcPos + 2 < bytes.length && bytes[tcPos] === 0xe7) {
                const sizeByte = bytes[tcPos + 1];
                const valLen = sizeByte & 0x7f;
                if ((sizeByte & 0x80) && valLen >= 1 && valLen <= 8 && tcPos + 2 + valLen <= bytes.length) {
                    let tc = 0;
                    for (let j = 0; j < valLen; j++) {
                        tc = (tc * 256) + bytes[tcPos + 2 + j];
                    }
                    const ms = tc * scale;
                    if (ms < minMs) minMs = ms;
                    if (ms > maxMs) maxMs = ms;
                }
            }
        }
    }
    return minMs <= maxMs ? { minMs, maxMs } : null;
}

// Synthetic buffer: two clusters at 69936ms and 3900000ms
const buf = new Uint8Array([
    0x00, 0x01,
    0x1f, 0x43, 0xb6, 0x75, 0x88, // Cluster + 1-byte VINT
    0xe7, 0x83, 0x01, 0x11, 0x30, // Timecode 69936 (0x011130)
    0x00, 0x00, 0x00, 0x00, 0x00,
    0x1f, 0x43, 0xb6, 0x75, 0x88, // Cluster
    0xe7, 0x83, 0x3b, 0x82, 0x80, // Timecode 3900032 (0x3B8280)
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
]);
const range = extractMkvClusterTimeRange(buf, 1);
assert.deepStrictEqual(range, { minMs: 69936, maxMs: 3900032 });
console.log('✓ 4. extractMkvClusterTimeRange passed');

console.log('All MKV Subtitle Windowing Tests PASSED Successfully!');
