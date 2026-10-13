import { CalculatorPage } from './CalculatorPage';
import type { Model } from './keymap';
import { Shell } from './Shell';

export default function App({ model }: { model: Model }) {
  return (
    <Shell model={model}>
      <CalculatorPage key={model} model={model} />
    </Shell>
  );
}
