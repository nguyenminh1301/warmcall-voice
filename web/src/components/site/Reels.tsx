import { glass, h2, sectionInner } from './classes';
import { useVisibleVideo } from './useVisibleVideo';
import './site.css';

const REELS = [
  { id: '6875327', poster: 'hero-phone', caption: 'Morning check-in' },
  { id: '7496257', poster: 'hero-coffee', caption: 'Tea first' },
  { id: '7330823', poster: 'hero-flatcap', caption: 'Call me at six' },
  { id: '8528734', poster: 'hero-colorful', caption: 'How was the visit?' },
  { id: '6931579', poster: 'hero-mug', caption: 'Back to the routine' },
] as const;

function Reel({ id, poster, caption }: { id: string; poster: string; caption: string }) {
  const video = useVisibleVideo();
  return (
    <figure className="sx-clip sx-rv flex-none w-[236px] m-0">
      <div className="relative aspect-[9/16] rounded-[20px] overflow-hidden bg-[#E9E3DC]">
        <video
          ref={video}
          className="absolute inset-0 w-full h-full object-cover"
          src={`/brand/video/reel-${id}.mp4`}
          poster={`/brand/photos/${poster}.webp`}
          muted
          loop
          playsInline
          preload="none"
          aria-hidden="true"
          tabIndex={-1}
        />
        <figcaption className={`absolute left-3 bottom-3 ${glass} rounded-full px-[11px] py-[5px] text-[12px]`}>{caption}</figcaption>
      </div>
    </figure>
  );
}

/** "A little company, every day": five vertical clips that play while in view. */
export function Reels() {
  return (
    <section className="pt-5 pb-[76px]" aria-labelledby="reels-h">
      <div className={`sx-rv ${sectionInner} mb-[30px]`}>
        <h2 id="reels-h" className={h2}>
          A little company,
          <br />
          every day
        </h2>
      </div>
      <div role="region" aria-label="Short clips" tabIndex={0} className="sx-reel flex gap-4 overflow-x-auto px-8 pb-1.5 max-w-[1304px] mx-auto box-border">
        {REELS.map((reel) => (
          <Reel key={reel.id} id={reel.id} poster={reel.poster} caption={reel.caption} />
        ))}
      </div>
    </section>
  );
}
