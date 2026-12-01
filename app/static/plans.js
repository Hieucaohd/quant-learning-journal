function initializePlanForm() {
  const kind = document.querySelector("#plan-kind");
  const priority = document.querySelector("#plan-priority");
  if (!kind || !priority) return;
  priority.hidden = kind.value === "habit";
}

initializePlanForm();
document.addEventListener("journal:render", initializePlanForm);
document.addEventListener("change", (event) => {
  if (event.target.id === "plan-kind") initializePlanForm();
});
