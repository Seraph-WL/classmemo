// This function runs in the publisher's catalogue document. Only follow controls that the page exposes to readers.
export async function followPublishedBook(book: {
  stage: string;
  grade: string;
  subject: string;
  url: string;
}) {
  const delay = () => new Promise((resolve) => setTimeout(resolve, 150));
  const links = () => [
    ...document.querySelectorAll<HTMLAnchorElement>(
      ".page_pc_btm_book_body a.read",
    ),
  ];
  const follow = () => {
    const link = links().find((anchor) => anchor.href === book.url);
    if (!link) return false;
    link.click();
    return true;
  };
  async function waitForChange(first: string | undefined) {
    for (let i = 0; i < 18; i++) {
      if (links().length && links()[0].href !== first) return;
      await delay();
    }
  }
  async function filter(label: string) {
    const control = [...document.querySelectorAll<HTMLElement>("li.item")].find(
      (item) => item.innerText.trim() === label && item.clientWidth > 0,
    );
    if (!control) return;
    const first = links()[0]?.href;
    control.click();
    await waitForChange(first);
  }
  for (let wait = 0; wait < 80 && !links().length; wait++) await delay();
  if (follow()) return true;
  if (book.stage === "高中") await filter("高中");
  await filter(book.subject === "生物" ? "生物学" : book.subject);
  if (follow()) return true;
  if (book.grade) await filter(book.grade);
  for (let page = 0; page < 25; page++) {
    if (follow()) return true;
    const next = document.querySelector<HTMLButtonElement>(".btn-next");
    const first = links()[0]?.href;
    if (!next || next.disabled || !first) return false;
    next.click();
    await waitForChange(first);
    if (links()[0]?.href === first) return false;
  }
  return false;
}
