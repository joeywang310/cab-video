import { Composition, registerRoot } from 'remotion'
import { demo, fps, timeline, type MovieProps } from './model'
import { Movie } from './movie'

const defaults: MovieProps = { project: demo, images: {}, sounds: {} }
function Root() {
  return (
    <Composition
      id="Cab"
      component={Movie}
      defaultProps={defaults}
      fps={fps}
      calculateMetadata={({ props }) => {
        const { total, width, height } = timeline(props)
        return { durationInFrames: total, width, height }
      }}
    />
  )
}
registerRoot(Root)
