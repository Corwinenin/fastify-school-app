import * as yup from "yup";
import { parseId } from "../lib/input.js";

const userSchema = {
  body: yup.object({
    name: yup.string().min(2),
    email: yup.string().email(),
    password: yup.string().min(5),
    passwordConfirmation: yup
      .string()
      .oneOf([yup.ref("password")], "Пароль и подтверждение не совпадают"),
  }),
};

export default async (app, _opts) => {
  const { db } = app;

  // Просмотр списка пользователей
  app.get("/users", { name: "users" }, async (_req, res) => {
    const { rows: users } = await db.query("SELECT * FROM users");

    return res.view("users/index", { users, flash: res.flash() });
  });

  // Форма создания нового пользователя
  app.get("/users/new", { name: "newUser" }, (_req, res) =>
    res.view("users/new", { flash: res.flash() }),
  );

  // Просмотр конкретного пользователя
  app.get("/users/:id", { name: "user" }, async (req, res) => {
    const userId = parseId(req.params.id);

    if (userId === null) {
      return res.code(404).send("User not found");
    }

    const { rows } = await db.query("SELECT * FROM users WHERE id = $1", [userId]);
    const user = rows[0];

    if (!user) {
      return res.code(404).send("User not found");
    }

    return res.view("users/show", { user, flash: res.flash() });
  });

  // Создание пользователя
  app.post("/users", { attachValidation: true, schema: userSchema }, async (req, res) => {
    const { name, email, password } = req.body;

    if (req.validationError) {
      req.flash("warning", req.validationError.message);
      return res.view("users/new", { name, email, flash: res.flash() });
    }

    await db.query("INSERT INTO users (name, email, password) VALUES ($1, $2, $3)", [
      name,
      email,
      password,
    ]);

    req.flash("success", "Пользователь успешно создан");
    return res.redirect(app.reverse("users"));
  });

  // Форма редактирования пользователя
  app.get("/users/:id/edit", { name: "editUser" }, async (req, res) => {
    const userId = parseId(req.params.id);

    if (userId === null) {
      return res.code(404).send("User not found");
    }

    const { rows } = await db.query("SELECT * FROM users WHERE id = $1", [userId]);
    const user = rows[0];

    if (!user) {
      return res.code(404).send("User not found");
    }

    return res.view("users/edit", { user, flash: res.flash() });
  });

  // Обновление пользователя
  app.patch("/users/:id", { attachValidation: true, schema: userSchema }, async (req, res) => {
    const userId = parseId(req.params.id);

    if (userId === null) {
      return res.code(404).send("User not found");
    }

    const { name, email, password } = req.body;

    if (req.validationError) {
      req.flash("warning", req.validationError.message);
      return res.view("users/edit", { user: { id: userId, name, email }, flash: res.flash() });
    }

    const { rows } = await db.query(
      "UPDATE users SET name = $1, email = $2, password = $3 WHERE id = $4 RETURNING id",
      [name, email, password, userId],
    );

    if (rows.length === 0) {
      return res.code(404).send("User not found");
    }

    req.flash("success", "Пользователь успешно отредактирован");
    return res.redirect(app.reverse("users"));
  });

  // Страница подтверждения удаления
  app.get("/users/:id/delete", { name: "deleteUser" }, async (req, res) => {
    const userId = parseId(req.params.id);

    if (userId === null) {
      return res.code(404).send("User not found");
    }

    const { rows } = await db.query("SELECT * FROM users WHERE id = $1", [userId]);
    const user = rows[0];

    if (!user) {
      return res.code(404).send("User not found");
    }

    const { rows: counts } = await db.query(
      "SELECT COUNT(*)::int AS count FROM enrollments WHERE user_id = $1",
      [userId],
    );

    return res.view("users/delete", {
      user,
      enrollmentsCount: counts[0].count,
      flash: res.flash(),
    });
  });

  // Удаление пользователя
  app.delete("/users/:id", async (req, res) => {
    const userId = parseId(req.params.id);

    if (userId === null) {
      return res.code(404).send("User not found");
    }

    // Блокировка строки пользователя не даёт записи появиться между проверкой и удалением.
    const outcome = await db.transaction(async (tx) => {
      const { rows: locked } = await tx.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [
        userId,
      ]);

      if (locked.length === 0) {
        return "missing";
      }

      const { rows: counts } = await tx.query(
        "SELECT COUNT(*)::int AS count FROM enrollments WHERE user_id = $1",
        [userId],
      );

      if (counts[0].count > 0) {
        return "has-enrollments";
      }

      await tx.query("DELETE FROM users WHERE id = $1", [userId]);
      return "deleted";
    });

    if (outcome === "missing") {
      req.flash("warning", "Пользователь не найден");
      return res.redirect(app.reverse("users"));
    }

    if (outcome === "has-enrollments") {
      req.flash("warning", "Нельзя удалить пользователя, который записан на курсы");
      return res.redirect(app.reverse("users"));
    }

    req.flash("success", "Пользователь успешно удален");
    return res.redirect(app.reverse("users"));
  });
};
