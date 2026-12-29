// Consent rules: the visitor came to learn the one habit — ask before you
// swap — and to know what the site does with the answer. The rules section
// carries the page's key fact and gets the tone step.
import DocPage from "./DocPage";
import type { PageProps } from "./registry";

export default function ConsentPage(props: PageProps) {
  return <DocPage {...props} bandOn="rules" />;
}
