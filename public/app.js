const btn = document.getElementById("btn");
const out = document.getElementById("out");

btn.onclick = async () => {
  out.textContent = "Loading...";
  const res = await fetch("/api/health");
  const json = await res.json();
  out.textContent = JSON.stringify(json, null, 2);
};
