import styles from './BallPip.module.css';

interface BallPipProps {
  label: string;
}

export function BallPip({ label }: BallPipProps) {
  let variant = styles.run;
  let spoken = `${label} runs`;

  if (label === 'W') {
    variant = styles.wicket;
    spoken = 'Wicket';
  } else if (label === '6' || label === 'nb+6') {
    variant = styles.six;
    spoken = label === '6' ? 'Six runs' : 'No-ball, six runs';
  } else if (label === '4' || label === 'nb+4') {
    variant = styles.four;
    spoken = label === '4' ? 'Four runs' : 'No-ball, four runs';
  } else if (label === '·') {
    variant = styles.dot;
    spoken = 'Dot ball';
  } else if (label.startsWith('wd') || label.startsWith('nb') || label.endsWith('b') || label.endsWith('lb')) {
    variant = styles.extra;
    spoken = `Extra ${label}`;
  } else if (label === '1') {
    spoken = '1 run';
  }

  return (
    <span className={`${styles.pip} ${variant}`} aria-label={spoken} title={spoken}>
      {label}
    </span>
  );
}
