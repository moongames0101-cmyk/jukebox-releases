// The PC jukebox's own matching rules, run on the cases
const ys = require(process.argv[2]);
const cases = JSON.parse(require('fs').readFileSync(process.argv[3], 'utf8'));
const out = cases.map((c) => ({
  songs: ys.songsFromResults(c.results, c.query, { audioOnly: true }),
  plain: ys.songsFromResults(c.results, c.query, {}),
  ranked: ys.rankMatches(c.results, c, c.avoid).map((r) => ({ score: Math.round(r.score * 1000) / 1000, videoId: r.song.videoId, channel: r.channel })),
  best: (ys.bestMatch(c.results, c, c.avoid) || {}).videoId || null,
}));
process.stdout.write(JSON.stringify(out));
