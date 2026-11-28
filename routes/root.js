export default async (app, _opts) => {
  // Главная страница
  app.get("/", { name: "root" }, (_req, res) => res.view("index", { flash: res.flash() }));
};
