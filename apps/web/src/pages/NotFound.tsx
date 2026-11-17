import { Link } from 'react-router';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <p className="stencil text-[8rem] leading-none text-volt/80">404</p>
      <h1 className="mt-4 text-4xl">Off the map</h1>
      <p className="mt-3 text-mute">The address may be mistyped, or the room may have closed.</p>
      <Link to="/" className="btn btn-primary btn-big mt-8">
        Back to base
      </Link>
    </div>
  );
}
