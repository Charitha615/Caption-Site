import { create } from 'zustand';
import { Bookmark, Camera, Heart, Home, MessageCircle, Music2, Plus, Search, Send, Share2, ThumbsDown, ThumbsUp, User, X, MoreVertical, AlertTriangle } from 'lucide-react';
import { clipEnd, type Clip } from '../model';
import { useVideoEditorStore } from '../store';

/**
 * "Phone view": the 9:16 preview with a see-through sketch of a short-video app's screen on top (side
 * buttons, name and caption at the bottom, tabs at the top), and the parts they cover shaded, so text
 * isn't placed where the app hides it. Only drawn in the editor, never exported. The sketches are
 * generic, not the apps' own artwork; the covered areas follow each platform's published safe zones.
 */

export type Platform = 'tiktok' | 'reels' | 'shorts';

/** Share of the frame each app covers, from each edge (frame = 1080 × 1920). */
export interface SafeZone {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const PLATFORMS: { id: Platform; label: string; title: string; zone: SafeZone }[] = [
  { id: 'tiktok', label: 'TikTok', title: 'TikTok', zone: { top: 0.08, bottom: 0.2, left: 0.05, right: 0.14 } },
  { id: 'reels', label: 'Reels', title: 'Instagram and Facebook Reels', zone: { top: 0.14, bottom: 0.3, left: 0.06, right: 0.14 } },
  { id: 'shorts', label: 'Shorts', title: 'YouTube Shorts', zone: { top: 0.08, bottom: 0.25, left: 0.05, right: 0.14 } },
];

export const zoneOf = (platform: Platform) => PLATFORMS.find((p) => p.id === platform)!.zone;

interface PhoneViewState {
  /** The app shown over the preview, or null for none. */
  platform: Platform | null;
  /** The app last shown (the toolbar button brings it back). */
  last: Platform;
  show: (platform: Platform | null) => void;
  toggle: () => void;
}

export const usePhoneView = create<PhoneViewState>((set, get) => ({
  platform: null,
  last: 'tiktok',
  show: (platform) => set(platform ? { platform, last: platform } : { platform: null }),
  toggle: () => set({ platform: get().platform ? null : get().last }),
}));

/** Text on screen at `t` whose middle sits where the app covers it. */
export function hiddenTexts(clips: Clip[], hiddenTracks: Set<string>, t: number, zone: SafeZone): Clip[] {
  return clips.filter(
    (c) => c.kind === 'text' && c.style && !hiddenTracks.has(c.trackId) && c.start <= t && clipEnd(c) > t
      && (c.style.y > 1 - zone.bottom || c.style.y < zone.top),
  );
}

/** Moves covered text back inside the safe area (a subtitles track moves as a whole). */
function moveIntoSafeArea(clips: Clip[], zone: SafeZone) {
  const s = useVideoEditorStore.getState();
  const subtitleTracks = new Set(s.tracks.filter((t) => t.subtitles).map((t) => t.id));
  const yFor = (c: Clip) => (c.style!.y > 1 - zone.bottom ? 1 - zone.bottom - 0.04 : zone.top + 0.04);
  const done = new Set<string>();
  for (const c of clips) {
    if (subtitleTracks.has(c.trackId)) {
      if (done.has(c.trackId)) continue;
      done.add(c.trackId);
      s.styleSubtitles({ y: yFor(c) }, c.trackId);
    } else {
      s.updateClip(c.id, { style: { y: yFor(c) } });
    }
  }
}

const pct = (v: number) => `${v * 100}%`;

/** Generic app buttons down the right side. */
function SideButtons({ platform }: { platform: Platform }) {
  const items = platform === 'shorts'
    ? [{ Icon: ThumbsUp, n: '12K' }, { Icon: ThumbsDown, n: '' }, { Icon: MessageCircle, n: '320' }, { Icon: Share2, n: '' }]
    : platform === 'reels'
      ? [{ Icon: Heart, n: '12K' }, { Icon: MessageCircle, n: '320' }, { Icon: Send, n: '' }, { Icon: MoreVertical, n: '' }]
      : [{ Icon: Heart, n: '12K' }, { Icon: MessageCircle, n: '320' }, { Icon: Bookmark, n: '1.2K' }, { Icon: Share2, n: '86' }];
  return (
    <div className={`ve-pv-side is-${platform}`}>
      {platform === 'tiktok' && (
        <span className="ve-pv-avatar"><User aria-hidden="true" /><span className="ve-pv-follow"><Plus aria-hidden="true" /></span></span>
      )}
      {items.map(({ Icon, n }, i) => (
        <span key={i} className="ve-pv-action"><Icon aria-hidden="true" />{n && <small>{n}</small>}</span>
      ))}
      {platform !== 'shorts' && <span className="ve-pv-disc"><Music2 aria-hidden="true" /></span>}
    </div>
  );
}

/** The sketch of one app's screen, sized to the preview frame. */
function AppScreen({ platform, zone }: { platform: Platform; zone: SafeZone }) {
  return (
    <>
      {/* Covered parts, shaded */}
      <div className="ve-pv-shade" style={{ top: 0, left: 0, right: 0, height: pct(zone.top) }} />
      <div className="ve-pv-shade" style={{ bottom: 0, left: 0, right: 0, height: pct(zone.bottom) }} />
      <div className="ve-pv-shade" style={{ top: pct(zone.top), bottom: pct(zone.bottom), left: 0, width: pct(zone.left) }} />
      <div className="ve-pv-shade" style={{ top: pct(zone.top), bottom: pct(zone.bottom), right: 0, width: pct(zone.right) }} />
      <div className="ve-pv-safe" style={{ top: pct(zone.top), bottom: pct(zone.bottom), left: pct(zone.left), right: pct(zone.right) }}>
        <span>Safe area</span>
      </div>

      {/* Top of the screen */}
      <div className="ve-pv-top">
        {platform === 'tiktok' && (
          <>
            <span className="ve-pv-tabs"><span>Following</span><strong>For You</strong></span>
            <Search aria-hidden="true" />
          </>
        )}
        {platform === 'reels' && (
          <>
            <strong className="ve-pv-title">Reels</strong>
            <Camera aria-hidden="true" />
          </>
        )}
        {platform === 'shorts' && (
          <>
            <span />
            <span className="ve-pv-icons"><Search aria-hidden="true" /><MoreVertical aria-hidden="true" /></span>
          </>
        )}
      </div>

      <SideButtons platform={platform} />

      {/* Name, caption and sound at the bottom */}
      <div className={`ve-pv-info is-${platform}`}>
        <strong>
          {platform !== 'tiktok' && <span className="ve-pv-mini-avatar"><User aria-hidden="true" /></span>}
          @your.channel
          {platform !== 'tiktok' && <span className="ve-pv-follow-btn">{platform === 'shorts' ? 'Subscribe' : 'Follow'}</span>}
        </strong>
        <span>Your caption text shows here with #hashtags… more</span>
        {platform !== 'shorts' && <span className="ve-pv-sound"><Music2 aria-hidden="true" /> Original audio · your.channel</span>}
      </div>

      {/* Bottom bar of the app */}
      {platform === 'tiktok' && (
        <div className="ve-pv-nav">
          <Home aria-hidden="true" /><Search aria-hidden="true" /><span className="ve-pv-plus"><Plus aria-hidden="true" /></span><MessageCircle aria-hidden="true" /><User aria-hidden="true" />
        </div>
      )}
      {platform !== 'tiktok' && <div className="ve-pv-progress" />}
    </>
  );
}

/** Over the preview frame (`width` × `height` px). Lets clicks through, so editing works as usual. */
export function PhoneViewOverlay({ width, height }: { width: number; height: number }) {
  const platform = usePhoneView((s) => s.platform);
  const aspect = useVideoEditorStore((s) => s.aspect);
  const playhead = useVideoEditorStore((s) => s.playhead);
  const clips = useVideoEditorStore((s) => s.clips);
  const tracks = useVideoEditorStore((s) => s.tracks);
  if (!platform || aspect !== '9:16' || !width || !height) return null;
  const zone = zoneOf(platform);
  const hidden = hiddenTexts(clips, new Set(tracks.filter((t) => t.hidden).map((t) => t.id)), playhead, zone);
  return (
    <>
      <div className="ve-pv" style={{ width, height, fontSize: Math.max(7, width / 32) }} aria-hidden="true">
        <AppScreen platform={platform} zone={zone} />
      </div>
      <div className="ve-pv-bar" role="group" aria-label="Phone view">
        {PLATFORMS.map((p) => (
          <button key={p.id} type="button" className={platform === p.id ? 'is-on' : ''} aria-pressed={platform === p.id} title={`How it looks on ${p.title}`} onClick={() => usePhoneView.getState().show(p.id)}>
            {p.label}
          </button>
        ))}
        <button type="button" className="ve-pv-close" aria-label="Hide phone view" title="Hide phone view" onClick={() => usePhoneView.getState().show(null)}>
          <X size={14} aria-hidden="true" />
        </button>
        {hidden.length > 0 && (
          <span className="ve-pv-warn" role="status">
            <span><AlertTriangle size={13} aria-hidden="true" /> {hidden.length === 1 ? 'A text is' : `${hidden.length} texts are`} under the app’s buttons here</span>
            <button type="button" onClick={() => moveIntoSafeArea(hidden, zone)}>Move into safe area</button>
          </span>
        )}
      </div>
    </>
  );
}
