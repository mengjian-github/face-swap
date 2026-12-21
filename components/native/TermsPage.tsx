// Terms of use: the visitor came to read the rules before using the tool.
// The acceptable-use section carries the page's key fact and gets the tone step.
import DocPage from "./DocPage";
import type { PageProps } from "./registry";

export default function TermsPage(props: PageProps) {
  return <DocPage {...props} bandOn="acceptable-use" />;
}
