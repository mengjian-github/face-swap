// Privacy policy: the visitor came to know what happens to their photos. The
// section that answers it — photos never leave the device — gets the tone step.
import DocPage from "./DocPage";
import type { PageProps } from "./registry";

export default function PrivacyPage(props: PageProps) {
  return <DocPage {...props} bandOn="photos-on-device" />;
}
