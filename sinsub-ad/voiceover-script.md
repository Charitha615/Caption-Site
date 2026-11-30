# සිංSub – 50s commercial · Voice-over script

Delivery: confident, warm, modern Sri Lankan Sinhala. Conversational, not "advertising voice".
Say English product words in English (captions, upload, export, style, Pro, 4K).
Target pace ≈ 2.3 words/sec. Leave the music hits at 3.0s, 41.0s and 44.3s clear.

| Time | Scene | Voice-over (Sinhala) | Pronunciation / notes |
|---|---|---|---|
| 00:00.5 – 00:04.8 | Opening | ඔයාගේ වීඩියෝ. ඔයාගේ කටහඬ. ඔයාගේ භාෂාව. | Slow, three beats. Land "භාෂාව" just after the logo hit (3.0s). |
| 00:05.3 – 00:10.6 | Problem | ගොඩක් caption tools වලට තේරෙන්නේ නෑ, ලංකාවේ අපි ඇත්තටම කතා කරන විදිහ. Toyota කියද්දී "ටොයොටා" කියලා ලියනවා. | Slight smile on "ටොයොටා". The wipe to AFTER lands at ~9.0s. |
| 00:11.2 – 00:15.8 | Introducing | ඒකට තමයි සිංSub. සිංහල. English. දෙකම එකපාර. | "සිංSub" = "sin-sub". Pause before "සිංහල". |
| 00:16.2 – 00:24.8 | How it works | Upload කරන්න. සිංහල සිංහලෙන්, English English වලින් ලියවෙනවා. හැම වචනයකටම තමන්ගේම timing එක. Style එකක් තෝරලා, Export කරන්න. | One phrase per step: 16.0 Upload · 17.8 Listen · 19.6 Time · 21.4 Style · 23.2 Export. |
| 00:25.2 – 00:34.8 | Features | Word-by-word captions, Hormozi ඇතුළු styles, timeline editor එකක්, MP4, SRT, VTT, TXT exports, AI voice-over, translation, script writing — Pro එකෙන් 4K දක්වා. | Brisk, list-like but warm. "4K" = "four-K", land at 33.7s. |
| 00:35.3 – 00:40.6 | Pricing | පටන් ගන්න සල්ලි ඕනේ නෑ. මාසෙට caption minutes පහළොවක් free. Pro එක මාසෙට රුපියල් හාරසිය අනූවයි. | "රුපියල් හාරසිය අනූවයි" lands with the counter (~37.6s). |
| 00:43.8 – 00:47.5 | Final | ඔයාගේ ඊළඟ වීඩියෝ එකට captions දැන්ම හදන්න. සිංSub dot cc. | Matches on-screen line. "sinsub dot see-see". |
| 00:47.5 – 00:50.0 | Tail | — | Silence under the sonic logo tail. |

## On-screen text (for reference, exactly as rendered)
- Your Videos. Your Voice. Your Language.
- Most tools don't understand how Sri Lanka really speaks.
- වීඩියෝ එකට සිංහල Captions, වචනයෙන් වචනයට. (real homepage, zoomed in the browser shot)
- Sinhala. English. Both at once.
- Upload · Listen · Time · Style · Export
- Pricing: FREE LKR 0 / PRO LKR 490 / Month (as on sinsub.cc pricing section)
- ඔයාගේ ඊළඟ වීඩියෝ එකට captions දැන්ම හදන්න.
- Start Creating. Start Free.
- sinsub.cc

## Mixing the VO in
The rendered MP4 carries music and sound effects only. Record the VO to the timings above, then:

```bash
ffmpeg -i sinsub-commercial-1920p.mp4 -i vo.wav -filter_complex "[1:a]asplit=2[sc][vo];[0:a][sc]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=300[duck];[duck][vo]amix=inputs=2:normalize=0[a]" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 256k sinsub-commercial-final.mp4
```
