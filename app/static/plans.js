function initializePlanForm() {
  const kind = document.querySelector("#plan-kind");
  const priority = document.querySelector("#plan-priority");
  if (!kind || !priority) return;
  const update = () => { priority.hidden = kind.value === "habit"; };
  kind.addEventListener("change", update);
  update();
}

initializePlanForm();
document.addEventListener("journal:render", initializePlanForm);
