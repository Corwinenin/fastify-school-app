import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build as buildAssets } from "vite";
import helper from "fastify-cli/helper.js";

const password = randomUUID();

let app;

beforeEach(async () => {
  app = await helper.build(["--options", "-l", "silent", "app.js"], {});
  return () => app.close();
});

const form = (payload) => ({
  headers: { "content-type": "application/x-www-form-urlencoded" },
  payload: new URLSearchParams(payload).toString(),
});

const enroll = (courseId, userId) =>
  app.inject({ method: "POST", url: `/courses/${courseId}/enrollments`, ...form({ userId }) });

const createUser = () =>
  app.inject({
    method: "POST",
    url: "/users",
    ...form({
      name: "bob",
      email: "bob@example.com",
      password,
      passwordConfirmation: password,
    }),
  });

// Сессия в тестах передаётся тем же способом, что и браузер: по заголовку Set-Cookie.
const cookieOf = (res) =>
  [res.headers["set-cookie"] ?? []]
    .flat()
    .map((header) => header.split(";")[0])
    .join("; ");

const pageWith = (url, res) =>
  app.inject({ method: "GET", url, headers: { cookie: cookieOf(res) } });

// Сборка стилей проверяется прогоном: её отказ выглядит как успех, потому что
// `main.css` оказывается на месте, а классов из шаблонов в нём нет, и страница
// приходит без оформления.
describe("assets", () => {
  // dist не коммитится, поэтому собираем его перед проверкой, а не полагаемся на
  // то, что `make build` уже выполнен.
  beforeAll(async () => {
    await buildAssets({ logLevel: "silent" });
  }, 60_000);

  it("отдаёт собранный css с классами из шаблонов", async () => {
    const res = await app.inject({ method: "GET", url: "/assets/main.css" });

    expect(res.statusCode).toBe(200);
    expect(res.payload).toContain(".text-muted");
    expect(res.payload).toContain(".bg-accent");
    expect(res.payload).toContain(".flash-success");
  });
});

describe("courses", () => {
  it("отдаёт список", async () => {
    const res = await app.inject({ method: "GET", url: "/courses" });

    expect(res.statusCode).toBe(200);
    expect(res.payload).toContain("JavaScript");
  });

  it("отмечает текущий раздел в меню и даёт мобильное меню", async () => {
    const res = await app.inject({ method: "GET", url: "/courses" });

    expect(res.payload).toMatch(/href="\/courses" aria-current="page"/);
    expect(res.payload).toContain("<summary");
  });

  it("фильтрует список по названию", async () => {
    const res = await app.inject({ method: "GET", url: "/courses?title=Fast" });

    expect(res.payload).toContain("Fastify");
    expect(res.payload).not.toContain("JavaScript");
  });

  it("не принимает символ % в фильтре за шаблон", async () => {
    const res = await app.inject({ method: "GET", url: "/courses?title=%25" });

    expect(res.statusCode).toBe(200);
    expect(res.payload).not.toContain("JavaScript");
  });

  it("отдаёт 404 на несуществующий курс", async () => {
    const res = await app.inject({ method: "GET", url: "/courses/999" });

    expect(res.statusCode).toBe(404);
  });

  it.each(["abc", "-1", "0", "99999999999"])("отдаёт 404 на курс с id %s", async (id) => {
    const res = await app.inject({ method: "GET", url: `/courses/${id}` });

    expect(res.statusCode).toBe(404);
  });

  it("создаёт курс", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/courses",
      ...form({ title: "Python", description: "Курс по Python" }),
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/courses");

    const list = await app.inject({ method: "GET", url: "/courses" });
    expect(list.payload).toContain("Python");
  });

  it("не создаёт курс с коротким названием", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/courses",
      ...form({ title: "a", description: "" }),
    });

    expect(res.statusCode).toBe(200);

    const list = await app.inject({ method: "GET", url: "/courses" });
    expect(list.payload).not.toContain(">a<");
  });

  it("отдаёт 404 при обновлении несуществующего курса", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/courses/999",
      ...form({ title: "Новое название", description: "" }),
    });

    expect(res.statusCode).toBe(404);
  });

  it("удаляет курс", async () => {
    const res = await app.inject({ method: "DELETE", url: "/courses/1" });

    expect(res.statusCode).toBe(302);

    const list = await app.inject({ method: "GET", url: "/courses" });
    expect(list.payload).not.toContain("JavaScript");
  });

  it("отдаёт 404 при удалении несуществующего курса", async () => {
    const res = await app.inject({ method: "DELETE", url: "/courses/999" });

    expect(res.statusCode).toBe(404);
  });

  it("выводит flash-сообщение из сессии на форме нового курса", async () => {
    await enroll(1, 1);
    const res = await app.inject({ method: "DELETE", url: "/courses/1" });

    const page = await pageWith("/courses/new", res);
    expect(page.statusCode).toBe(200);
    expect(page.payload).toContain("Нельзя удалить курс, на котором есть записавшиеся");
  });
});

describe("enrollments", () => {
  it("записывает пользователя на курс", async () => {
    const res = await enroll(1, 1);

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/courses/1");

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("admin@example.com");
    expect(page.payload).toContain("Пользователь записан на курс");
  });

  it("показывает сообщение об успехе один раз", async () => {
    const res = await enroll(1, 1);

    const first = await pageWith("/courses/1", res);
    expect(first.payload).toContain("Пользователь записан на курс");

    const second = await pageWith("/courses/1", first);
    expect(second.payload).not.toContain("Пользователь записан на курс");
  });

  it("отдаёт сессию с путём /, чтобы в браузере не было двух cookie session", async () => {
    const res = await enroll(1, 1);

    expect(String(res.headers["set-cookie"])).toContain("Path=/");
  });

  it("не записывает пользователя повторно", async () => {
    await enroll(1, 1);
    const res = await enroll(1, 1);

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("Пользователь уже записан на этот курс");
    expect(page.payload.split("admin@example.com")).toHaveLength(2);
  });

  it("выдерживает параллельные повторные записи", async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, () => enroll(1, 1)));

    expect(responses.every((res) => res.statusCode === 302)).toBe(true);

    const page = await app.inject({ method: "GET", url: "/courses/1" });
    expect(page.payload.split("admin@example.com")).toHaveLength(2);
  });

  it.each(["abc", "-1", "99999999999"])("отдаёт 404 при записи на курс с id %s", async (id) => {
    const res = await enroll(id, 1);

    expect(res.statusCode).toBe(404);
  });

  it("отдаёт 404 при записи на несуществующий курс", async () => {
    const res = await enroll(999, 1);

    expect(res.statusCode).toBe(404);
  });

  it("не записывает несуществующего пользователя", async () => {
    const res = await enroll(1, 999);

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("Пользователь не найден");
    expect(page.payload).not.toContain("Отменить запись");
  });

  it("не принимает слишком большой userId и не падает с ошибкой", async () => {
    const res = await enroll(1, "99999999999");

    expect(res.statusCode).toBe(302);

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("Пользователь не найден");
  });

  it("не принимает дробный userId", async () => {
    const res = await enroll(1, "1.5");

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("Пользователь не найден");
    expect(page.payload).not.toContain("Отменить запись");
  });

  it("сообщает, что пользователь не выбран", async () => {
    const res = await enroll(1, "");

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toMatch(/data-flash="warning"[^>]*>Выберите пользователя<\/div>/);
  });

  it("отменяет запись", async () => {
    await enroll(1, 1);

    const res = await app.inject({ method: "DELETE", url: "/courses/1/enrollments/1" });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/courses/1");

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("Запись отменена");
    expect(page.payload).toContain("На курс пока никто не записан");
  });

  it("сообщает, что отменять нечего, если записи нет", async () => {
    const res = await app.inject({ method: "DELETE", url: "/courses/1/enrollments/999" });

    const page = await pageWith("/courses/1", res);
    expect(page.payload).toContain("Запись не найдена");
    expect(page.payload).not.toContain("Запись отменена");
  });

  it("отдаёт 404 при отмене с нечисловым id записи", async () => {
    const res = await app.inject({ method: "DELETE", url: "/courses/1/enrollments/abc" });

    expect(res.statusCode).toBe(404);
  });

  it("не отменяет запись через другой курс", async () => {
    await enroll(1, 1);

    await app.inject({ method: "DELETE", url: "/courses/2/enrollments/1" });

    const page = await app.inject({ method: "GET", url: "/courses/1" });
    expect(page.payload).toContain("Отменить запись");
  });

  it("показывает пустой список записавшихся", async () => {
    const res = await app.inject({ method: "GET", url: "/courses/1" });

    expect(res.payload).toContain("На курс пока никто не записан");
  });

  it("показывает дату записи в формате ДД.ММ.ГГГГ", async () => {
    await enroll(1, 1);

    const page = await app.inject({ method: "GET", url: "/courses/1" });
    expect(page.payload).toMatch(/\d{2}\.\d{2}\.\d{4}/);
  });

  it("экранирует HTML в имени записавшегося", async () => {
    await app.inject({
      method: "POST",
      url: "/users",
      ...form({
        name: "<i>eve</i>",
        email: "eve@example.com",
        password,
        passwordConfirmation: password,
      }),
    });
    await enroll(1, 2);

    const page = await app.inject({ method: "GET", url: "/courses/1" });
    expect(page.payload).toContain("&lt;i&gt;eve&lt;/i&gt;");
    expect(page.payload).not.toContain("<i>eve</i>");
  });

  it("показывает счётчик записавшихся в списке курсов", async () => {
    await enroll(1, 1);

    const list = await app.inject({ method: "GET", url: "/courses" });

    expect(list.payload).toContain("Записано: 1");
    expect(list.payload).toContain("Записано: 0");
  });

  it("ищет пользователя для записи по имени", async () => {
    await createUser();

    const page = await app.inject({ method: "GET", url: "/courses/1?q=bob" });
    expect(page.payload).toContain("bob (bob@example.com)");
    expect(page.payload).not.toContain("admin (admin@example.com)");
  });

  it("показывает, что поиск ничего не нашёл", async () => {
    const page = await app.inject({ method: "GET", url: "/courses/1?q=zzz" });

    expect(page.payload).toContain("Никто не найден по запросу");
  });

  it("не принимает символ % в поиске за шаблон", async () => {
    const page = await app.inject({ method: "GET", url: "/courses/1?q=%25" });

    expect(page.payload).toContain("Никто не найден по запросу");
  });

  it("не удаляет курс с записями и сообщает об этом", async () => {
    await enroll(1, 1);

    const res = await app.inject({ method: "DELETE", url: "/courses/1" });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/courses/1");

    const page = await pageWith("/courses/1", res);
    expect(page.statusCode).toBe(200);
    expect(page.payload).toContain("Нельзя удалить курс, на котором есть записавшиеся");
  });
});

describe("teachers", () => {
  it("отдаёт список", async () => {
    const res = await app.inject({ method: "GET", url: "/teachers" });

    expect(res.statusCode).toBe(200);
  });

  it("отдаёт 404 на несуществующего преподавателя", async () => {
    const res = await app.inject({ method: "GET", url: "/teachers/999" });

    expect(res.statusCode).toBe(404);
  });

  it("создаёт преподавателя", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/teachers",
      ...form({ name: "Анна Петрова", email: "anna@example.com" }),
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/teachers");

    const list = await app.inject({ method: "GET", url: "/teachers" });
    expect(list.payload).toContain("Анна Петрова");
    expect(list.payload).toContain("anna@example.com");
  });

  it("не создаёт преподавателя с коротким именем", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/teachers",
      ...form({ name: "a", email: "a@example.com" }),
    });

    expect(res.statusCode).toBe(200);

    const list = await app.inject({ method: "GET", url: "/teachers" });
    expect(list.payload).not.toContain("a@example.com");
  });

  it("не создаёт преподавателя с некорректным емейлом", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/teachers",
      ...form({ name: "Анна Петрова", email: "не-почта" }),
    });

    expect(res.statusCode).toBe(200);

    const list = await app.inject({ method: "GET", url: "/teachers" });
    expect(list.payload).not.toContain("Анна Петрова");
  });

  it("обновляет преподавателя", async () => {
    await app.inject({
      method: "POST",
      url: "/teachers",
      ...form({ name: "Пётр Иванов", email: "petr@example.com" }),
    });

    const res = await app.inject({
      method: "PATCH",
      url: "/teachers/1",
      ...form({ name: "Пётр Сидоров", email: "sidorov@example.com" }),
    });

    expect(res.statusCode).toBe(302);

    const list = await app.inject({ method: "GET", url: "/teachers" });
    expect(list.payload).toContain("Пётр Сидоров");
    expect(list.payload).not.toContain("petr@example.com");
  });

  it("удаляет преподавателя", async () => {
    await app.inject({
      method: "POST",
      url: "/teachers",
      ...form({ name: "Пётр Иванов", email: "petr@example.com" }),
    });

    const res = await app.inject({ method: "DELETE", url: "/teachers/1" });

    expect(res.statusCode).toBe(302);

    const list = await app.inject({ method: "GET", url: "/teachers" });
    expect(list.payload).not.toContain("petr@example.com");
  });
});

describe("users", () => {
  it("отдаёт страницу пользователя", async () => {
    const res = await app.inject({ method: "GET", url: "/users/1" });

    expect(res.statusCode).toBe(200);
    expect(res.payload).toContain("admin@example.com");
  });

  it.each(["abc", "-1", "99999999999"])("отдаёт 404 на пользователя с id %s", async (id) => {
    const res = await app.inject({ method: "GET", url: `/users/${id}` });

    expect(res.statusCode).toBe(404);
  });

  it("не создаёт пользователя с неверным подтверждением пароля", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/users",
      ...form({
        name: "bob",
        email: "bob@example.com",
        password: "secret",
        passwordConfirmation: "other",
      }),
    });

    expect(res.statusCode).toBe(200);

    const list = await app.inject({ method: "GET", url: "/users" });
    expect(list.payload).not.toContain("bob@example.com");
  });

  it("показывает страницу подтверждения удаления без записей", async () => {
    await createUser();

    const res = await app.inject({ method: "GET", url: "/users/2/delete" });

    expect(res.statusCode).toBe(200);
    expect(res.payload).toContain("Подтвердить удаление");
  });

  it("не показывает подтверждение удаления пользователя с записями", async () => {
    await enroll(1, 1);

    const res = await app.inject({ method: "GET", url: "/users/1/delete" });

    expect(res.statusCode).toBe(200);
    expect(res.payload).toContain("Записей: 1");
    expect(res.payload).not.toContain("Подтвердить удаление");
  });

  it.each(["999", "abc", "99999999999"])(
    "отдаёт 404 на подтверждение удаления для id %s",
    async (id) => {
      const res = await app.inject({ method: "GET", url: `/users/${id}/delete` });

      expect(res.statusCode).toBe(404);
    },
  );

  it("ведёт на подтверждение из списка и карточки", async () => {
    const list = await app.inject({ method: "GET", url: "/users" });
    const card = await app.inject({ method: "GET", url: "/users/1" });

    expect(list.payload).toContain("/users/1/delete");
    expect(card.payload).toContain("/users/1/delete");
    expect(list.payload).not.toContain("/users/1?_method=DELETE");
    expect(card.payload).not.toContain("/users/1?_method=DELETE");
  });

  it("удаляет пользователя без записей", async () => {
    await createUser();

    const res = await app.inject({ method: "DELETE", url: "/users/2" });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/users");

    const list = await app.inject({ method: "GET", url: "/users" });
    expect(list.payload).not.toContain("bob@example.com");
  });

  it("не удаляет пользователя с записями и сообщает об этом", async () => {
    await enroll(1, 1);

    const res = await app.inject({ method: "DELETE", url: "/users/1" });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/users");

    const list = await pageWith("/users", res);
    expect(list.payload).toContain("Нельзя удалить пользователя, который записан на курсы");

    const card = await app.inject({ method: "GET", url: "/users/1" });
    expect(card.statusCode).toBe(200);
  });

  it("сообщает, что удалять нечего, если пользователя нет", async () => {
    const res = await app.inject({ method: "DELETE", url: "/users/999" });

    const list = await pageWith("/users", res);
    expect(list.payload).toContain("Пользователь не найден");
    expect(list.payload).not.toContain("Пользователь успешно удален");
  });

  it("выдерживает одновременное удаление пользователя и его запись", async () => {
    await createUser();

    const [enrolled, deleted] = await Promise.all([
      enroll(1, 2),
      app.inject({ method: "DELETE", url: "/users/2" }),
    ]);

    expect(enrolled.statusCode).toBe(302);
    expect(deleted.statusCode).toBe(302);
  });

  it("сообщает, что пользователя нет, при правке несуществующего", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: "/users/999",
      ...form({
        name: "bob",
        email: "bob@example.com",
        password,
        passwordConfirmation: password,
      }),
    });

    expect(res.statusCode).toBe(404);
  });
});
