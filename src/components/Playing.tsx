import ui from './Playing.module.css';

/** Moving level bars for the current track; they settle when it is paused. */
export default function Playing({ moving }: { moving: boolean }) {
  return <i className={ui.bars} data-moving={moving} aria-hidden="true"><i/><i/><i/></i>;
}
