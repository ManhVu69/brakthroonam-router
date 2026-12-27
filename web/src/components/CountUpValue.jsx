import { useCountUp } from '../hooks/use-count-up';

export default function CountUpValue({ value, format }) {
  const displayed = useCountUp(value);
  return format ? format(displayed) : displayed;
}
