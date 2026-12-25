/** Opens `#/<page>/<event number>`. */
export default function EventNumberForm({ page, label, hint, button }) {
  const open = (event) => {
    event.preventDefault();
    window.location.hash = `#/${page}/${new FormData(event.currentTarget).get('number')}`;
  };
  return (
    <form className="panel" onSubmit={open}>
      <label className="field">
        <span>{label}</span>
        <input name="number" inputMode="numeric" pattern="[1-9][0-9]*" title="A whole number, such as 12" autoComplete="off" required />
        <small>{hint}</small>
      </label>
      <button className="button quiet">{button}</button>
    </form>
  );
}
