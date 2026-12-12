const failures = [
  [/not a bot|confirm you.re human|HTTP Error 429/i, 'verification', 'YouTube is blocking requests from Apollo’s server. Tap the recording title to listen on YouTube.'],
  [/private video|age.restricted|sign in|members.only/i, 'restricted', 'YouTube requires an account to access this recording. Choose a public recording.'],
  [/video unavailable|not available in your country|removed by/i, 'unavailable', 'This recording is unavailable to Apollo. Choose another version.'],
  [/larger than|filesize|file is too large/i, 'size', 'This recording exceeds the 30 MB download limit.'],
  [/does not pass filter|does not match filter|does not match the filter/i, 'duration', 'Choose a finished recording up to 10 minutes long.'],
  [/HTTP Error 403|forbidden/i, 'denied', 'YouTube refused the audio download. Try another recording or tap its title to listen.'],
  [/requested format|no video formats|no formats found/i, 'format', 'YouTube did not offer usable audio for this version. Choose another recording.'],
  [/ffmpeg|ffprobe|postprocessing/i, 'encoding', 'Apollo couldn’t encode this recording as MP3. Try another version.'],
  [/timed out|timeout/i, 'timeout', 'The download timed out. Please try again.'],
] as const;

export function conversionError(details: string) {
  const match = failures.find(([pattern]) => pattern.test(details));
  return match ? { reason: match[1], message: match[2] } :
    { reason: 'unknown', message: 'Apollo couldn’t prepare the MP3. Try another recording or retry in a moment.' };
}
