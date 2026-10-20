Synthetic 440 Hz mono tones at 48 kHz, about 0.2 seconds each. Generated locally with FFmpeg; no personal or licensed recordings. Tests use these files directly and do not require an encoder.

Generate each tone from `sine=frequency=440:sample_rate=48000:duration=0.2` using the codec for its extension: pcm_s16le (WAV), libmp3lame (MP3), aac (M4A and ADTS AAC), libvorbis (OGG), libopus (Opus) and flac (FLAC).

`isom.m4a` remuxes `tone.m4a` with `-c copy -brand isom` to exercise shared MP4 container brands. `cover.mp3` remuxes `tone.mp3` with a synthetic red 16 × 16 PNG marked `attached_pic`, exercising album art without treating audio as a movie.
