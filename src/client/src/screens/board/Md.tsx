// Markdown on the board (descriptions, comments), drawn exactly as the project reader draws it: react-markdown with
// remark-gfm and the reader's `markdown` class. No rehype-raw, so raw HTML shows as text, and react-markdown's
// default URL check drops `javascript:` and other unsafe links — keep it that way (03-client_spec.md).

import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function Md({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
    </div>
  );
}
