/**
 * While this is on a page, printing shows only that page's own content:
 * the site banner, header and footer are left off the paper.
 *
 * It hides everything that is not the main column, inside it, or wrapped
 * around it, so it keeps working if the site's frame changes.
 */
export function PrintStyles() {
  return (
    <style>{`
@media print {
  @page { margin: 14mm; }
  html, body { background: #fff !important; background-image: none !important; }
  body *:not(#main):not(#main *):not(:has(#main)) { display: none !important; }
  #main { display: block !important; }
  #main a[href] { text-decoration: none; }
}
`}</style>
  );
}
