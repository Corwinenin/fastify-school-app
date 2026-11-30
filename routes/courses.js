import * as yup from "yup";
import { likePattern, parseId } from "../lib/input.js";

const courseSchema = {
  body: yup.object({
    title: yup.string().min(2),
  }),
};

const formatDate = (date) =>
  new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }).format(
    date,
  );

export default async (app, _opts) => {
  const { db } = app;

  // Просмотр списка курсов
  app.get("/courses", { name: "courses" }, async (req, res) => {
    const title = String(req.query.title ?? "");

    const { rows: courses } = await db.query(
      `SELECT c.*, COUNT(e.id)::int AS enrollments_count
       FROM courses c
       LEFT JOIN enrollments e ON e.course_id = c.id
       WHERE $1::text IS NULL OR c.title ILIKE $1
       GROUP BY c.id
       ORDER BY c.id`,
      [title ? likePattern(title) : null],
    );

    return res.view("courses/index", { courses, title, flash: res.flash() });
  });

  // Форма создания нового курса
  app.get("/courses/new", { name: "newCourse" }, (_req, res) =>
    res.view("courses/new", { flash: res.flash() }),
  );

  // Просмотр конкретного курса
  app.get("/courses/:id", { name: "course" }, async (req, res) => {
    const courseId = parseId(req.params.id);

    if (courseId === null) {
      return res.code(404).send("Course not found");
    }

    const { rows } = await db.query("SELECT * FROM courses WHERE id = $1", [courseId]);
    const course = rows[0];

    if (!course) {
      return res.code(404).send("Course not found");
    }

    const { rows: enrollmentRows } = await db.query(
      `SELECT e.id, u.name, u.email, e.created_at
       FROM enrollments e
       JOIN users u ON u.id = e.user_id
       WHERE e.course_id = $1
       ORDER BY e.created_at, e.id`,
      [courseId],
    );
    const enrollments = enrollmentRows.map((row) => ({
      ...row,
      enrolled_on: formatDate(row.created_at),
    }));

    const query = String(req.query.q ?? "").trim();
    const { rows: availableUsers } = await db.query(
      `SELECT id, name, email
       FROM users
       WHERE id NOT IN (SELECT user_id FROM enrollments WHERE course_id = $1)
         AND ($2::text IS NULL OR name ILIKE $2 OR email ILIKE $2)
       ORDER BY name`,
      [courseId, query ? likePattern(query) : null],
    );

    return res.view("courses/show", {
      course,
      enrollments,
      availableUsers,
      query,
      flash: res.flash(),
    });
  });

  // Создание курса
  app.post("/courses", { attachValidation: true, schema: courseSchema }, async (req, res) => {
    const { title, description } = req.body;

    if (req.validationError) {
      req.flash("warning", req.validationError.message);
      return res.view("courses/new", { title, description, flash: res.flash() });
    }

    await db.query("INSERT INTO courses (title, description) VALUES ($1, $2)", [
      title,
      description,
    ]);

    req.flash("success", "Курс успешно создан");
    return res.redirect(app.reverse("courses"));
  });

  // Форма редактирования курса
  app.get("/courses/:id/edit", { name: "editCourse" }, async (req, res) => {
    const courseId = parseId(req.params.id);

    if (courseId === null) {
      return res.code(404).send("Course not found");
    }

    const { rows } = await db.query("SELECT * FROM courses WHERE id = $1", [courseId]);
    const course = rows[0];

    if (!course) {
      return res.code(404).send("Course not found");
    }

    return res.view("courses/edit", { course, flash: res.flash() });
  });

  // Обновление курса
  app.patch("/courses/:id", { attachValidation: true, schema: courseSchema }, async (req, res) => {
    const courseId = parseId(req.params.id);

    if (courseId === null) {
      return res.code(404).send("Course not found");
    }

    const { title, description } = req.body;

    if (req.validationError) {
      req.flash("warning", req.validationError.message);
      return res.view("courses/edit", {
        course: { id: courseId, title, description },
        flash: res.flash(),
      });
    }

    const { rows } = await db.query(
      "UPDATE courses SET title = $1, description = $2 WHERE id = $3 RETURNING id",
      [title, description, courseId],
    );

    if (rows.length === 0) {
      return res.code(404).send("Course not found");
    }

    req.flash("success", "Курс успешно отредактирован");
    return res.redirect(app.reverse("courses"));
  });

  // Удаление курса
  app.delete("/courses/:id", async (req, res) => {
    const courseId = parseId(req.params.id);

    if (courseId === null) {
      return res.code(404).send("Course not found");
    }

    // Блокировка строки курса не даёт записи появиться между проверкой и удалением.
    const outcome = await db.transaction(async (tx) => {
      const { rows: locked } = await tx.query("SELECT id FROM courses WHERE id = $1 FOR UPDATE", [
        courseId,
      ]);

      if (locked.length === 0) {
        return "missing";
      }

      const { rows: counts } = await tx.query(
        "SELECT COUNT(*)::int AS count FROM enrollments WHERE course_id = $1",
        [courseId],
      );

      if (counts[0].count > 0) {
        return "has-enrollments";
      }

      await tx.query("DELETE FROM courses WHERE id = $1", [courseId]);
      return "deleted";
    });

    if (outcome === "missing") {
      return res.code(404).send("Course not found");
    }

    if (outcome === "has-enrollments") {
      req.flash("warning", "Нельзя удалить курс, на котором есть записавшиеся");
      return res.redirect(app.reverse("course", { id: courseId }));
    }

    req.flash("success", "Курс успешно удален");
    return res.redirect(app.reverse("courses"));
  });
};
