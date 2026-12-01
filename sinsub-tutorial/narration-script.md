# සිංSub User Guide – narration timing

Shortened to fit the 2:55 video: about 2:02 of speech, with a short pause after each line. Start each line at its start time; it should finish before the end time.

| Start | End | Line |
|---|---|---|
| 0:00.3 | 0:02.9 | ඔයාත් Videos හදන කෙනෙක්ද? |
| 0:02.9 | 0:07.5 | Sinhala, English Captions දාන්න තාම පැය ගණන් යනවද? |
| 0:07.5 | 0:11.7 | විනාඩි කිහිපයකින් සිංSub එකෙන් Captions හදමු! |
| 0:12.3 | 0:15.6 | මුලින්ම sinsub.cc Website එකට යන්න. |
| 0:15.6 | 0:19.2 | Account එකක් තියෙනවා නම් Sign In කරන්න. |
| 0:19.2 | 0:24.4 | අලුත් කෙනෙක් නම් Start Free එකෙන් Free Account එකක් හදාගන්න. |
| 0:24.4 | 0:29.7 | කිසිම Software එකක් Install කරන්න ඕනේ නෑ. Browser එකෙන්ම වැඩ. |
| 0:30.3 | 0:35.5 | පළවෙනි වතාවට Account & Usage Section එක බලන්න. |
| 0:35.5 | 0:41.1 | අවශ්‍ය නම් ඔයාගේ Google API Key එක මෙතනට එකතු කරන්න. |
| 0:41.1 | 0:44.7 | එක වතාවක් Setup කළාම ඇති. |
| 0:45.3 | 0:50.1 | දැන් අපි පළවෙනි Video එකට Captions හදමු. |
| 0:50.1 | 0:55.4 | Upload Option එකෙන් ඔයාගේ Video එක Upload කරන්න. |
| 0:55.4 | 1:00.3 | MP4, MOV, WEBM, MKV වගේ Formats වැඩ කරනවා. |
| 1:00.3 | 1:04.7 | Upload එක ඉවර වුණාම ඊළඟ පියවරට යමු. |
| 1:05.3 | 1:08.7 | දැන් Captions Generate කරමු. |
| 1:08.7 | 1:13.7 | සිංහල, English මිශ්‍ර කතාවත් හරියටම හඳුනාගන්නවා. |
| 1:13.7 | 1:19.1 | උදාහරණයක් විදිහට, "අද අපි Toyota Aqua එක Review කරමු". |
| 1:19.1 | 1:24.7 | English වචන English වලින්, සිංහල වචන සිංහලෙන්ම ලියවෙනවා. |
| 1:25.3 | 1:28.6 | Captions ලෑස්තියි. |
| 1:28.6 | 1:33.4 | ඕනෑම වචනයක් ඔයාට වෙනස් කරන්න පුළුවන්. |
| 1:33.4 | 1:37.9 | මෙතන තියෙනවා Word-by-Word Timing. |
| 1:37.9 | 1:42.1 | හැම වචනයකටම වෙනම Timing එකක්. |
| 1:42.1 | 1:47.7 | ඒ නිසා Timing එකත් ලේසියෙන් Edit කරන්න පුළුවන්. |
| 1:48.3 | 1:53.1 | දැන් Video එක ලස්සන කරමු. |
| 1:53.1 | 2:00.3 | Spotlight, Hormozi, Word Box, Minimal වගේ Styles තියෙනවා. |
| 2:00.3 | 2:07.7 | Video එකට ගැළපෙන Style එක තෝරලා, Font එකත් Customize කරන්න. |
| 2:08.3 | 2:13.2 | SinSub එකේ Built-in Video Editor එකකුත් තියෙනවා. |
| 2:13.2 | 2:18.2 | Timeline එකෙන් Video එකේ වෙනස්කම් කරන්න පුළුවන්. |
| 2:18.2 | 2:22.2 | අන්තිමට Export ඔබලා Format එක තෝරන්න. |
| 2:22.2 | 2:27.8 | MP4 Video එකක් හරි SRT, VTT, TXT Files හරි ගන්න පුළුවන්. |
| 2:27.8 | 2:31.6 | Resolution එක ඔයාගේ Plan එක අනුව. |
| 2:31.6 | 2:34.7 | මෙන්න අපේ Final Video එක! |
| 2:35.3 | 2:40.0 | ඉතින් මේ විදිහට ලේසියෙන්ම Professional Captions හදාගන්න. |
| 2:40.0 | 2:43.1 | Free Plan එකෙන්ම පටන් ගන්න පුළුවන්. |
| 2:43.1 | 2:45.2 | අදම sinsub.cc එකට යන්න. |
| 2:45.2 | 2:48.3 | සිංSub – සිංහල Creators ලා වෙනුවෙන්. |
| 2:48.3 | 2:51.2 | Link එක Description එකේ තියෙනවා. |
| 2:51.2 | 2:54.7 | ඔයාගේ ඊළඟ Video එකට Captions දැන්ම හදන්න! |

## Mixing your recording in

```bash
ffmpeg -i sinsub-user-guide.mp4 -i narration.wav -filter_complex "[1:a]asplit=2[sc][vo];[0:a][sc]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=300[duck];[duck][vo]amix=inputs=2:normalize=0[a]" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 256k sinsub-user-guide-final.mp4
```
