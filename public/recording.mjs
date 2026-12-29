// Ask the same origin which recording exists; absence must not become a media error.
export async function recordingSource(name, fetchImpl = fetch) {
  if (!/^[a-z]+$/.test(name)) return null;
  try {
    const response = await fetchImpl(`./api/recording?name=${name}`, { cache: 'no-store' });
    if (!response.ok) return null;
    const { source } = await response.json();
    return source === 'm4a' || source === 'wav' ? `./stories/${name}/recording.${source}` : null;
  } catch {
    return null;
  }
}
