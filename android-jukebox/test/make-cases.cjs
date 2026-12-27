// Builds varied YouTube results (titles, channels, lengths) for the matching-rules comparison
const titles = [
  'Mr. Brightside', 'The Killers - Mr. Brightside (Official Music Video)', 'Mr. Brightside (Official Audio)', 'Mr Brightside [Live at Wembley]',
  'Mr. Brightside - Remastered 2011', 'Mr. Brightside (Sped Up)', 'The Killers - Mr. Brightside | Lyrics', 'Mr. Brightside (Cover) by Someone',
  'Bohemian Rhapsody (Official Video Remastered)', 'Queen – Bohemian Rhapsody (Official Video)', 'Bohemian Rhapsody - Live Aid 1985',
  'Dancing Queen', 'ABBA - Dancing Queen (Official Lyric Video)', 'Dancing Queen (Karaoke Version)', 'Café del Mar — Énergie 52 (Original Mix)',
  'Taylor Swift - Shake It Off (Taylor\'s Version) [Official Audio]', 'Shake It Off', 'Hello', 'Adele - Hello (Official Music Video)', 'Hello Kitty Theme Song',
  'Wonderwall (Remastered)', 'Oasis - Wonderwall (Official Video)', 'Wonderwall - Acoustic', 'Live Forever', 'Oasis - Live Forever (Official HD Remastered Video)',
  'Sweet Caroline', 'Neil Diamond - Sweet Caroline (Audio)', '1 Hour of Sweet Caroline', 'Sweet Caroline | Full Album', 'Song – Artist – Extra Bit',
  'Uptown Funk (feat. Bruno Mars)', 'Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars', 'Levitating (Visualizer)', 'Dua Lipa - Levitating Featuring DaBaby (Official Music Video)',
  'Blinding Lights (Instrumental)', 'The Weeknd - Blinding Lights (Official Audio)', 'Blinding Lights [M/V]', 'Song - ', 'Crème Brûlée &amp; Friends &quot;Hit&quot;',
];
const channels = ['The Killers - Topic', 'TheKillersVEVO', 'The Killers', 'Queen Official', 'QueenVEVO', 'ABBA', 'ABBA - Topic', 'Random Covers', 'Taylor Swift', 'TaylorSwiftVEVO',
  'Adele', 'Oasis', 'oasisVEVO', 'Neil Diamond - Topic', 'Mark Ronson', 'Dua Lipa', 'The Weeknd - Topic', 'Music Mixes 24/7', 'Ye', 'Énergie Records'];
let seed = 11;
const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
const cases = [];
for (let c = 0; c < 300; c++) {
  const n = 3 + rnd(10);
  const results = [];
  for (let i = 0; i < n; i++) {
    results.push({
      id: ('v' + c + '_' + i + 'xxxxxxxxxxx').slice(0, 11), title: titles[rnd(titles.length)], author: { name: channels[rnd(channels.length)], badges: rnd(5) === 0 ? ['Official Artist Channel'] : [] },
      lengthSeconds: [0, 30, 59, 61, 180, 203, 222, 240, 241, 300, 1000, 1300][rnd(12)], viewCount: rnd(1000000),
      thumbnails: rnd(2) ? [{ url: 'https://i.ytimg.com/a.jpg', width: 120 }, { url: 'https://i.ytimg.com/b.jpg', width: 480 }] : [],
      isLive: rnd(20) === 0, isUpcoming: false,
    });
  }
  const want = [['Mr. Brightside', 'The Killers'], ['Bohemian Rhapsody', 'Queen'], ['Dancing Queen', 'ABBA'], ['Hello', 'Adele'], ['Uptown Funk', 'Mark Ronson & Bruno Mars'], ['Live Forever', 'Oasis'], ['Blinding Lights', 'The Weeknd']][rnd(7)];
  cases.push({ results, query: ['mr brightside', 'queen', 'live forever', 'sweet caroline karaoke', 'hello', 'remix'][rnd(6)], title: want[0], artist: want[1], duration: [0, 222, 240, 203][rnd(4)], avoid: rnd(3) === 0 ? [results[0].id] : [] });
}
require('fs').writeFileSync(process.argv[2], JSON.stringify(cases));
