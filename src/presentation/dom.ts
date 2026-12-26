type Child = Node | string | null | false;

/** Creates an element. Strings become text nodes, so player names can never inject markup. */
export const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & { style?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  const { style, ...rest } = properties;
  Object.assign(element, rest);
  if (style) element.style.cssText = style;
  element.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return element;
};

/** Writes text only when it changed: the HUD runs every frame. */
export const setText = (element: Element, text: string): void => {
  if (element.textContent !== text) element.textContent = text;
};
