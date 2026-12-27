// Cookie policy: the visitor came to know what the site stores. The section
// that answers it — the site uses no non-essential cookies — gets the tone step.
import DocPage from "./DocPage";
import type { PageProps } from "./registry";

export default function CookiesPage(props: PageProps) {
  return <DocPage {...props} bandOn="cookies" />;
}
