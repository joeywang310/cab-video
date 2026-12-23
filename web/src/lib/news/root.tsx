import { Composition, registerRoot } from 'remotion'
import { demo, sequence, fps, type Props } from './model'
import { Bulletin } from './movie'
const defaults: Props = { show: demo, speech: {} }
function Root() {
  return (
    <Composition
      id="Daily"
      component={Bulletin}
      width={1920}
      height={1080}
      fps={fps}
      defaultProps={defaults}
      calculateMetadata={({ props }) => ({ durationInFrames: sequence(props.show, props.speech).total })}
    />
  )
}
registerRoot(Root)
