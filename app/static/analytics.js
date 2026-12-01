document.addEventListener("change", (event) => {
  if (event.target.matches("[data-analytics-scope] select")) {
    event.target.form.requestSubmit();
  }
});
