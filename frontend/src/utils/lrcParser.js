// Parse LRC lyrics ("[mm:ss.xx] text"). A line may carry several timestamps when it
// repeats (e.g. a chorus: "[00:30.00][01:45.20] text"); each becomes its own entry.
export function parseLRC(lrcString) {
  if (!lrcString) return [];
  const stamp = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const lyrics = [];

  for (const raw of lrcString.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const times = [];
    let rest = line;
    let match;
    stamp.lastIndex = 0;
    // Collect the timestamps at the start of the line
    while ((match = stamp.exec(rest)) && match.index === 0) {
      const ms = match[3] ? parseInt(match[3].padEnd(3, "0"), 10) : 0;
      times.push(parseInt(match[1], 10) * 60 + parseInt(match[2], 10) + ms / 1000);
      rest = rest.slice(match[0].length);
      stamp.lastIndex = 0;
    }
    const text = rest.trim();
    if (!text) continue;
    for (const time of times) lyrics.push({ time, text });
  }
  return lyrics.sort((a, b) => a.time - b.time);
}
