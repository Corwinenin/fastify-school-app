import * as yup from "yup";
import { parseId } from "../lib/input.js";

const enrollmentSchema = {
  body: yup.object({
    userId: yup.number().typeError("Выберите пользователя").required("Выберите пользователя"),
  }),
};

export default async (app, _opts) => {
  const { db } = app;

  // Запись пользователя на курс
  app.post(
    "/courses/:id/enrollments",
    { name: "enrollments", attachValidation: true, schema: enrollmentSchema },
    async (req, res) => {
      const courseId = parseId(req.params.id);

      if (courseId === null) {
        return res.code(404).send("Course not found");
      }

      if (req.validationError) {
        req.flash("warning", req.validationError.message);
        return res.redirect(app.reverse("course", { id: courseId }));
      }

      const userId = parseId(req.body.userId);

      // FOR KEY SHARE: если курс или пользователя удаляют одновременно, запись
      // дождётся конца удаления и увидит, что строки уже нет.
      const outcome = await db.transaction(async (tx) => {
        const { rows: courses } = await tx.query(
          "SELECT id FROM courses WHERE id = $1 FOR KEY SHARE",
          [courseId],
        );

        if (courses.length === 0) {
          return "no-course";
        }

        if (userId === null) {
          return "no-user";
        }

        const { rows: users } = await tx.query("SELECT id FROM users WHERE id = $1 FOR KEY SHARE", [
          userId,
        ]);

        if (users.length === 0) {
          return "no-user";
        }

        const { rows } = await tx.query(
          "INSERT INTO enrollments (course_id, user_id) VALUES ($1, $2) ON CONFLICT (course_id, user_id) DO NOTHING RETURNING id",
          [courseId, userId],
        );

        return rows.length === 0 ? "exists" : "created";
      });

      if (outcome === "no-course") {
        return res.code(404).send("Course not found");
      }

      if (outcome === "no-user") {
        req.flash("warning", "Пользователь не найден");
      } else if (outcome === "exists") {
        req.flash("warning", "Пользователь уже записан на этот курс");
      } else {
        req.flash("success", "Пользователь записан на курс");
      }

      return res.redirect(app.reverse("course", { id: courseId }));
    },
  );

  // Отмена записи
  app.delete("/courses/:id/enrollments/:enrollmentId", { name: "enrollment" }, async (req, res) => {
    const courseId = parseId(req.params.id);
    const enrollmentId = parseId(req.params.enrollmentId);

    if (courseId === null || enrollmentId === null) {
      return res.code(404).send("Enrollment not found");
    }

    const { rows } = await db.query(
      "DELETE FROM enrollments WHERE id = $1 AND course_id = $2 RETURNING id",
      [enrollmentId, courseId],
    );

    if (rows.length === 0) {
      req.flash("warning", "Запись не найдена");
    } else {
      req.flash("success", "Запись отменена");
    }

    return res.redirect(app.reverse("course", { id: courseId }));
  });
};
