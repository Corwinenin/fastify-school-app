const MAX_INT = 2147483647;

// Id приходят из адреса строкой. Проверка здесь, а не в базе: нечисловой или
// слишком большой id иначе падает с ошибкой 500.
export const parseId = (value) => {
  const text = String(value ?? "");

  if (!/^\d+$/.test(text)) {
    return null;
  }

  const id = Number(text);
  return id >= 1 && id <= MAX_INT ? id : null;
};

// В ILIKE символы % и _ работают как шаблоны, поэтому их экранируем.
export const likePattern = (text) => `%${String(text).replace(/[\\%_]/g, "\\$&")}%`;
