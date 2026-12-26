/**
 * Release notes: one blog post per version at /blog/v<major>-<minor>-<patch>, listed newest first
 * at /blog. Each post is prerendered to HTML, listed in the sitemap and linked from the footer.
 *
 * Releasing a version: add an entry at the TOP of RELEASES (the newest one is the app's current
 * version, shown in the sidebar). Use today's date and keep the earlier entries unchanged.
 */

export interface ReleaseItem {
  title: string;
  text: string;
}

export interface Release {
  /** Semantic version, e.g. "1.0.0". */
  version: string;
  /** Release day (YYYY-MM-DD). */
  date: string;
  /** Headline of the post (without the version). */
  title: string;
  /** Search-result description, about 150 characters. */
  description: string;
  /** Opening paragraph of the post. */
  intro: string;
  added: ReleaseItem[];
  improved?: ReleaseItem[];
  fixed?: ReleaseItem[];
}

export const RELEASES: Release[] = [
  {
    version: '1.3.0',
    date: '2026-12-26',
    title: 'Captions, video and audio, working together',
    description: 'Sinsub 1.3: the new Audio Editor makes slowed + reverb, sped up, lo-fi and 8D versions of a song, and cleans background noise from voice recordings.',
    intro: 'Version 1.3 adds the Audio Editor. Change the sound of a song or clean up a voice recording, compare before and after, then download the result. It is included in Pro and Unlimited.',
    added: [
      { title: 'Thirteen sound styles', text: 'Soft acoustic, Slowed + reverb, Sped up, Lo-fi, 8D audio, Bass boost and Karaoke for music; Clean voice, Podcast voice and Phone / radio for speech; and Deep voice, Chipmunk and Robot voice changers. Fine-tune speed, pitch, reverb, bass, treble, fades and noise removal yourself.' },
      { title: 'Captions, video and audio together', text: 'Open a caption project’s sound in the Audio Editor and save it back: the captions stay in time, and you can always return to the original sound. Send a clip from the video editor and put the new sound back on it, or add any result to your video.' },
      { title: 'Record and add background music', text: 'Record your voice in the browser, then add music that gets quieter while you speak. Use a ready-made style, free to use anywhere, or your own file.' },
      { title: 'Karaoke versions', text: 'Take the singer out of a stereo song and keep the music. Some echo of the voice can stay.' },
      { title: 'Before and after preview', text: 'Hear a 30-second preview first and switch between the original and the new sound while it plays.' },
      { title: 'Trim on a waveform', text: 'Drag the ends of the waveform to keep only the part you want.' },
      { title: 'Files or links', text: 'Use an audio or video file up to 200 MB, or paste a link. Up to 15 minutes are processed at a time. Use only songs you own or have permission to use.' },
      { title: 'Keep the video', text: 'Start from a video and get an MP4 back with the new sound, or download just the sound as MP3, WAV or M4A.' },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-14',
    title: 'Turn long videos into Shorts',
    description: 'Sinsub 1.2: make Shorts from a long video, auto-reframe 16:9 to 9:16 so the speaker stays in shot, remove “um” and “uh”, and a better caption editor on phones.',
    intro: 'Version 1.2 helps you get more out of one long video. Sinsub finds the best moments, turns them into vertical Shorts that follow the speaker, and cleans up filler words, all inside the video editor.',
    added: [
      { title: 'Long video to Shorts', text: 'Sinsub reads your subtitles and picks the best moments for Shorts, each with a score and a hook line. Choose how many and how long (15–30, 30–60 or 60–90 seconds), then open one to edit or export them all. You can also make a highlight reel. Pro and Unlimited.' },
      { title: 'Auto-reframe', text: 'Change a 16:9 video to 9:16, 1:1 or 4:5 and the frame follows the person speaking, moving smoothly and cutting cleanly at scene changes. It runs in your browser, so your video is not uploaded for it. Pro and Unlimited.' },
      { title: 'Remove filler words', text: 'Find “um”, “uh”, “like” and their Sinhala sounds in your subtitles, tick the ones to remove and cut them from the video in one step. Subtitle lines are shortened to match. Free for everyone.' },
      { title: 'Hook titles for Shorts', text: 'Each Short can start with a bold hook line on screen for the first three seconds, written from what is said in the clip.' },
    ],
    improved: [
      { title: 'Caption editor on phones', text: 'The phone layout has an Export button in the header and a new More tab with templates, media and settings. The play controls and header fit small screens better.' },
      { title: 'Better fit on small screens', text: 'The top bar, Projects page and project page now fit phones without sideways scrolling, and each page shows its own title.' },
    ],
    fixed: [
      { title: 'Cutting inside a subtitle line', text: 'Cutting part of the video inside a subtitle line now shortens that line instead of leaving two copies of the same text.' },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-10',
    title: 'Every caption style, right inside the video editor',
    description: 'Sinsub 1.1: the video editor’s subtitles get every caption editor style and tool, the new Line Karaoke style, 2K and 4K exports, and drag-to-place on the preview.',
    intro: 'Version 1.1 brings the caption editor into the video editor. Styles, timing, importing and language tools now work the same in both, so you can finish your subtitles without leaving your edit.',
    added: [
      { title: 'All caption styles in the video editor', text: 'Subtitles in the video editor now have every caption editor style and setting: presets, fonts, colours, outline, shadow, background, key words, word-by-word effects, position and your saved templates. What you see in the preview is what you export.' },
      { title: 'Line Karaoke style', text: 'A new style at the top of the list: white bold text with a black outline, and the spoken word turns yellow. The whole line stays on screen, with no fade in or out. It is the new starting style for video editor subtitles on Pro.' },
      { title: 'Import your script and match it to the speech', text: 'Paste your script or open an SRT, VTT or text file. Sinsub can line every word up with the speech in your video, spread the lines over the video, or start them at the playhead. You can also replace the existing subtitles, add to them or start a new track.' },
      { title: 'Choose the key word', text: 'Styles with a bigger key word, such as Key Pop and Key Stack, normally pick the longest word. Now you can pick any word of a caption instead, or none, in the caption editor and in the video editor. Your choice is used in the export too.' },
      { title: 'Caption details', text: 'Each subtitle line shows its reading speed, exact start and end times and its language (Sinhala, English or mixed). You can split, merge, duplicate or nudge it, and put back the original text with one click.' },
      { title: '2K and 4K exports in the video editor', text: 'Pro can now export from the video editor in 2K and 4K, as well as 480p, 720p and Full HD.' },
      { title: 'Move, resize and rotate on the preview', text: 'Drag text, images and subtitles straight on the video. Corner handles resize them, a knob turns them, and guides help you centre them.' },
      { title: 'Shapes and quick fades', text: 'Add shapes such as arrows, circles and speech bubbles (stars, hearts, ticks and more on Pro). Fade any clip in or out with one click.' },
      { title: 'Video editor projects in your Projects list', text: 'Video editor projects now appear on the dashboard and on the Projects page, next to your caption projects.' },
      { title: 'Notices from the Sinsub team', text: 'Important notices, such as planned maintenance, now appear as a banner on whatever page you are on.' },
    ],
    improved: [
      { title: 'Jobs keep running when you look elsewhere', text: 'Link downloads, AI subtitles, voice-overs and other AI tools keep working when you switch panels or leave the editor. A small pill shows what is still running and takes you back.' },
      { title: 'Pro styles are clearly marked', text: 'Pro styles show a Pro badge. On Free, the export tells you which lines use them and can switch them to free styles in one click.' },
      { title: 'Clearer Google key messages', text: 'A Google API key is only rejected when Google says it is invalid, and you see Google’s real reason when something goes wrong.' },
      { title: 'More space for active projects', text: 'Projects you have not opened or changed for 28 days are deleted, together with their videos and exports, to keep space for the projects you are working on.' },
    ],
    fixed: [
      { title: 'Subtitle import button', text: 'The Import button under Subtitles in the video editor works again. It now opens in its own window.' },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-30',
    title: 'Fair AI limits for every Google key, and this blog',
    description: 'Sinsub 1.0: AI limits now follow your Google API key. Free-tier keys get economy captions that fit Google’s limits; keys with billing have no daily cap.',
    intro: 'Sinsub 1.0 is our first numbered release. It makes AI captioning work well with the free Google API keys most of you use, removes the daily limit for keys with billing on, and starts this blog so you can see what changes in each version.',
    added: [
      { title: 'Limits that follow your Google key', text: 'When you save or verify your Google API key, Sinsub checks whether billing is on for it. Keys with billing have no daily AI limit from Sinsub, because Google bills you directly. Your plan’s monthly limits still apply.' },
      { title: 'Economy captions for free Google keys', text: 'On a free-tier key, captions use one AI request for every 30 seconds of speech instead of two. You can caption about twice as much each day before Google says no. Free keys can caption up to 5 minutes a day, and that limit resets at Google’s midnight.' },
      { title: 'Today’s limits on Plan & usage', text: 'Plan & usage shows whether your key is on the free tier or has billing on, how many caption minutes you have used today, and when the daily limit resets.' },
      { title: 'What’s new blog', text: 'Every version now gets its own post here, starting with the history of everything we have released so far. The current version is shown at the bottom of the sidebar inside the app.' },
    ],
    improved: [
      { title: 'Videos no longer stop half-way', text: 'Before captioning starts, Sinsub works out how many AI requests the video needs. If today’s allowance can’t cover the whole video, it tells you straight away instead of failing part of the way through.' },
      { title: 'Fewer wasted requests', text: 'When Google says your key has used its daily quota, Sinsub stops at once instead of retrying, so it doesn’t use up more of your Google quota.' },
      { title: 'A safety cap for internal accounts', text: 'AI voices on Sinsub’s own key now have a daily cap on every plan, so a single account can’t run up an unexpected bill.' },
    ],
  },
  {
    version: '0.8.0',
    date: '2026-11-29',
    title: 'AI included with Pro',
    description: 'Sinsub 0.8: Pro runs every AI tool on Sinsub’s own key, no Google key needed. Plus AI conversations with several voices and big key-word caption styles.',
    intro: 'With version 0.8, Pro just works: every AI tool runs on Sinsub’s own Google key, so you don’t need a key of your own.',
    added: [
      { title: 'No Google key needed on Pro', text: 'Captions, AI voices, translation and the other AI tools run on Sinsub’s key for Pro users, with up to 20,000 AI voice characters a day. After that, your own key is used if you have saved one.' },
      { title: 'AI conversations', text: 'Write a script as “Name: line” turns, give each character a voice, and get one natural back-and-forth voice-over.' },
      { title: 'Big key-word captions', text: 'New Pro caption effects make the important word in each line bigger, or stack it, for the punchy short-video look.' },
      { title: 'AI voice usage', text: 'Plan & usage shows how many AI voices you made today and when Google’s free limit on your key resets.' },
    ],
    improved: [
      { title: 'Clearer voice limit messages', text: 'When Google limits AI voices on your key, Sinsub tells you whether it’s the daily limit or a short wait, and how long to wait.' },
    ],
  },
  {
    version: '0.7.0',
    date: '2026-11-28',
    title: 'Sinsub Pro, free trials and notifications',
    description: 'Sinsub 0.7 brings the Pro plan (LKR 490 a month) paid by bank transfer, a 7-day free trial, in-app notifications, a guided tour and captions behind the speaker.',
    intro: 'Version 0.7 adds Sinsub Pro, a 7-day free trial, and a lot of polish across the app.',
    added: [
      { title: 'Free and Pro plans', text: 'Pro is LKR 490 a month or LKR 3,990 a year. It gives you 600 caption minutes, 4K exports with no watermark, every caption style and the AI tools. Pay by bank transfer and upload the slip on the Billing page or send it on WhatsApp.' },
      { title: '7-day free Pro trial', text: 'Try everything in Pro free for a week, once per account, with no payment needed.' },
      { title: 'Captions behind the person', text: 'A Pro effect that places captions behind the speaker, so the text looks like part of the scene.' },
      { title: 'Notifications', text: 'A bell in the app tells you when a render finishes, your plan changes or a reported problem is fixed.' },
      { title: 'Guided tour', text: 'New accounts get a short tour of the dashboard, the editor and where to find everything.' },
      { title: 'Video editor projects in your account', text: 'Video editor projects are saved to your account, so you can carry on from another device. Your media files stay on your own device.' },
      { title: 'From captions to the video editor', text: 'Send a captioned video straight from the caption editor to the video editor, captions included.' },
      { title: 'Report a problem', text: 'Report an issue from inside the app, with an optional screenshot. We reply in the app when it’s fixed.' },
    ],
    improved: [
      { title: 'Sinhala website', text: 'Every public page now has a Sinhala version at sinsub.cc/si.' },
      { title: 'Account security', text: 'Password reset by email, a list of the devices you’re signed in on, and better protection against throwaway sign-ups.' },
    ],
  },
  {
    version: '0.6.0',
    date: '2026-11-25',
    title: 'The online video editor',
    description: 'Sinsub 0.6 adds a full video editor in the browser: AI subtitles, AI voice-over, noise and silence removal, green screen, music, stabilisation and more.',
    intro: 'Version 0.6 is our biggest release yet: a complete video editor that runs in your browser, with AI tools made for Sinhala creators.',
    added: [
      { title: 'Multi-track video editor', text: 'Cut and arrange clips, images, text and audio on a timeline, with filters and transitions, then export an MP4. Your media stays on your device.' },
      { title: 'AI subtitles in Sinhala, English and Tamil', text: 'Caption the whole timeline in one click, with the same Sinhala accuracy as uploaded videos.' },
      { title: 'AI voice-over', text: 'Type a script and pick a voice to get a natural Sinhala, Tamil or English voice-over.' },
      { title: 'AI writing tools', text: 'Write a script, get title ideas, find highlights and translate captions.' },
      { title: 'Clean audio', text: 'Remove steady background noise like fans, hum and traffic, and cut out silent pauses automatically.' },
      { title: 'Green screen, music and stabilisation', text: 'Remove a green background, add royalty-free background music made in the browser, and smooth out shaky handheld clips.' },
      { title: 'Import from a link', text: 'Bring a video into the editor straight from a link.' },
    ],
    improved: [
      { title: 'Guides and feature pages', text: 'New how-to guides for adding Sinhala subtitles to YouTube, TikTok and Reels videos and making SRT files.' },
    ],
  },
  {
    version: '0.5.0',
    date: '2026-11-23',
    title: 'Google sign-in and reviews',
    description: 'Sinsub 0.5: sign in with your Google account in one tap, rate Sinsub and read what other creators say, plus a new look with our සිංSub logo.',
    intro: 'Version 0.5 makes it quicker to get started, and gives Sinsub its own look.',
    added: [
      { title: 'Sign in with Google', text: 'Create an account or sign in with your Google account in one tap.' },
      { title: 'Reviews', text: 'Rate Sinsub from your account. Approved reviews appear on the home page.' },
      { title: 'Pricing page', text: 'A clear side-by-side comparison of what each plan includes.' },
    ],
    improved: [
      { title: 'New brand', text: 'The new සිංSub logo, and a refreshed home page and sign-in screens.' },
    ],
  },
  {
    version: '0.4.0',
    date: '2026-11-22',
    title: 'Mixed Sinhala and English captions',
    description: 'Sinsub 0.4 writes English words spoken in Sinhala speech in English letters, makes captions from your own script and imports existing SRT or VTT files.',
    intro: 'Sri Lankans mix Sinhala and English all the time. Version 0.4 writes captions the way people actually talk.',
    added: [
      { title: 'English words in English letters', text: 'Words like “phone”, “video” or brand names spoken inside Sinhala speech are written in English letters, not spelt out in Sinhala.' },
      { title: 'Captions from your script', text: 'Paste the script you read from, and Sinsub times your exact words to the speech.' },
      { title: 'Custom vocabulary', text: 'Add names and special words so the AI spells them correctly.' },
      { title: 'Import captions', text: 'Bring in existing SRT or VTT captions and style them in the editor.' },
      { title: 'Games while you wait', text: 'Play a quick mini-game while your captions are being made.' },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-11-14',
    title: 'More accurate Sinhala, and your own Google key',
    description: 'Sinsub 0.3: a new speech model with word timings, Sinhala letters that never break, a second AI check of every caption, and resumable uploads for big videos.',
    intro: 'Version 0.3 is about accuracy: better Sinhala transcription, and the tools you need to trust it.',
    added: [
      { title: 'New speech model', text: 'Speech is transcribed in short parts with a dedicated transcription model, so fewer words are missed and every word is timed.' },
      { title: 'Second AI check', text: 'After each part is transcribed, the AI listens again and fixes misheard words, with the original kept so you can compare.' },
      { title: 'Use your own Google API key', text: 'Add a free key from Google AI Studio on your account page, and captions are generated with it.' },
      { title: 'Resumable uploads', text: 'Big videos are uploaded in pieces, and pick up where they left off if your connection drops.' },
    ],
    fixed: [
      { title: 'Sinhala letters that don’t break', text: 'Joined letters like ශ්‍රී and ක්‍ෂ are written correctly in captions, subtitle files and exported videos.' },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-11-12',
    title: 'Caption editor and video export',
    description: 'Sinsub 0.2 adds the caption editor with timeline, styles and templates, and exports MP4 videos with captions burned in, plus SRT, VTT and TXT files.',
    intro: 'Version 0.2 turns automatic captions into finished videos.',
    added: [
      { title: 'Caption editor', text: 'Edit every word, fix timings on a timeline, and see the result live on your video. Changes save automatically.' },
      { title: 'Caption styles and templates', text: 'Pick a ready-made style, change fonts, colours and position, and save your own templates.' },
      { title: 'MP4 export', text: 'Render your video with the captions burned in, using proper Sinhala fonts.' },
      { title: 'Subtitle files', text: 'Download SRT, VTT or plain-text files for YouTube and other platforms.' },
    ],
  },
  {
    version: '0.1.0',
    date: '2026-10-27',
    title: 'The first version of Sinsub',
    description: 'Sinsub 0.1, where it started: upload a video and get automatic Sinhala and English captions, with your projects kept together on one dashboard.',
    intro: 'The first version of Sinsub: a simple way for Sinhala creators to get captions without typing them by hand.',
    added: [
      { title: 'Automatic captions', text: 'Upload a video and get Sinhala or English captions made by AI.' },
      { title: 'Projects and dashboard', text: 'Every video is a project, kept together on your dashboard with its captions.' },
      { title: 'Free account', text: 'Sign up with your email and start captioning for free.' },
    ],
  },
];

export const CURRENT_RELEASE = RELEASES[0];
export const CURRENT_VERSION = CURRENT_RELEASE.version;

export const BLOG_PATH = '/blog';

/** "/blog/v1-0-0" */
export const releasePath = (release: Release) => `${BLOG_PATH}/v${release.version.replace(/\./g, '-')}`;

export const releaseAt = (path: string) => RELEASES.find((r) => releasePath(r) === path);

export const RELEASE_PATHS = RELEASES.map(releasePath);
